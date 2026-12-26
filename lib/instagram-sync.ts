import { and, eq, gte, inArray, or } from 'drizzle-orm';
import { getD1, getDb } from '../db';
import { appSettings, contentItems, instagramMedia, integrationConnections, statusEvents } from '../db/schema';
import { applyContentCreate, applyStatusChange, q, type D1 } from './content-writes';
import { decryptToken, encryptToken, tokenKey } from './integrations/crypto';
import { checkKey, readLatest, readMany, readOlder, type Page } from './integrations/instagram';
import { accountRequests, InstagramError, isReel, phuket, readDay, readReel, reelRequests, timeOf, type IgMedia } from './integrations/instagram-core';
import { ensureInstagramSchema } from './integrations/instagram-schema';
import { addDays, arrange, INSTAGRAM_STATE_KEY, parseInstagramState, type Card, type InstagramState, type Post, type Slot } from './instagram-days';
import { headline } from './instagram-match';
import { DAY_SLOTS_KEY, mergePlan, PLAN_SETTINGS_KEY } from './plan-settings';
import { heldDays, parseDaySlots, publishPlan } from './publish-plan';
import { AUTO_ACTOR, catchUpSchedule, resyncPublishDates } from './resync';
import { normalizeShootValues } from './shoot-values';

/**
 * The site itself looks at Instagram every hour (Cloudflare cron, worker/index.ts): no Claude, no other service. Two halves, each in its own
 * run because the free plan gives 10 ms of processor time: checkPosts puts the calendar in line with what came out, collectFigures fills
 * «Аналитика». The calendar changes only after a complete answer; any trouble is just written down for people.
 */
export const INSTAGRAM = 'Instagram'; // name in the history of a card
/** The calendar up to the day before was compared with Instagram by hand (December 2026). From here on every day is checked. */
export const START = '2026-12-26';
const WINDOW = 7, ASSUMED = 45, HISTORY = 270, ACCOUNT_DAYS = 90;
/** Posts of a day may still come after midnight; from this hour on the day before is over. */
const DAY_OVER = 6;

type Conn = typeof integrationConnections.$inferSelect;
type Work = (c: { conn: Conn; token: string }, state: InstagramState) => Promise<{ more: boolean }>;
export type Outcome = { connected: boolean; more: boolean; error?: string };
const d1 = () => getD1() as unknown as D1;
type Statement = ReturnType<D1['prepare']>;
/** All of them or none, in one transaction. */
const run = async (statements: (Statement | false)[]) => { const list = statements.filter(x => x !== false); if (list.length) await d1().batch(list); };
const later = (a: string, b: string) => (a > b ? a : b), earlier = (a: string, b: string) => (a < b ? a : b);

async function connection() {
  const [conn] = await getDb().select().from(integrationConnections).where(eq(integrationConnections.provider, 'instagram')).limit(1);
  if (!conn?.tokenCipher || !conn.accountId) return null;
  const key = await tokenKey();
  try { if (key) return { conn, token: await decryptToken(conn.tokenCipher, key) }; } catch { /* the secret of the server was replaced */ }
  throw new InstagramError('key', 'Ключ Instagram не читается. Вставь его на странице подключения ещё раз.');
}

async function readState(): Promise<InstagramState> {
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, INSTAGRAM_STATE_KEY)).limit(1);
  return parseInstagramState(row?.value);
}
const saveState = (state: InstagramState, now: string) => q(d1())`INSERT INTO app_settings (key, value, updated_at, updated_by, revision) VALUES (${INSTAGRAM_STATE_KEY}, ${JSON.stringify(state)}, ${now}, ${INSTAGRAM}, 1)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by, revision = revision + 1`;

/** Runs one half and keeps what went wrong. Only a good look at the posts moves «проверено». */
async function guarded(part: 'posts' | 'figures', work: Work): Promise<Outcome> {
  let more = false, error: string | undefined;
  try {
    await ensureInstagramSchema();
    const c = await connection();
    if (!c) return { connected: false, more: false };
    more = (await work(c, await readState())).more;
  } catch (e) {
    if (!(e instanceof InstagramError)) console.error('instagram', part, e);
    error = e instanceof InstagramError ? e.message : 'Данные Instagram не записались, сайт проверит снова через час.';
  }
  const now = new Date().toISOString(), sql = q(d1()), state = await readState();
  const known = state.trouble[part];
  if (error) state.trouble[part] = error; else delete state.trouble[part];
  const shown = state.trouble.posts ?? state.trouble.figures ?? null;
  await run([
    known !== error && saveState(state, now),
    sql`UPDATE integration_connections SET last_sync_at = CASE WHEN ${part === 'posts' && !error ? 1 : 0} = 1 THEN ${now} ELSE last_sync_at END, last_error = ${shown}, updated_at = ${now}
      WHERE provider = 'instagram' AND token_cipher IS NOT NULL`,
  ]);
  return { connected: true, more, error };
}

// ---- Connection --------------------------------------------------------------------------------------------------

/** Checks the key with Instagram first; what was connected before stays when it is refused. The key is stored encrypted and never shown again. */
export async function connectInstagram(token: string, actor: string) {
  const key = await tokenKey();
  if (!key) throw new InstagramError('other', 'На сервере нет секрета, которым шифруется ключ.');
  const account = await checkKey(token);
  await ensureInstagramSchema();
  const now = new Date().toISOString(), cipher = await encryptToken(token, key), sql = q(d1()), state = await readState();
  await run([
    sql`INSERT INTO integration_connections (provider, status, account_id, account_name, token_cipher, token_expires_at, last_error, updated_at)
      VALUES ('instagram', 'connected', ${account.id}, ${account.username}, ${cipher}, ${account.expiresAt}, NULL, ${now})
      ON CONFLICT(provider) DO UPDATE SET status = excluded.status, account_id = excluded.account_id, account_name = excluded.account_name, token_cipher = excluded.token_cipher,
        token_expires_at = excluded.token_expires_at, last_error = NULL, oauth_state = NULL, updated_at = excluded.updated_at`,
    saveState({ ...state, trouble: {} }, now),
    journal('connect', actor, now, { account: account.username }),
  ]);
}
/** Removes the key. Posts, links and figures stay as history. */
export async function disconnectInstagram(actor: string) {
  const now = new Date().toISOString();
  await run([q(d1())`UPDATE integration_connections SET status = 'disconnected', token_cipher = NULL, token_expires_at = NULL, last_error = NULL, updated_at = ${now} WHERE provider = 'instagram'`, journal('disconnect', actor, now, {})]);
}
const journal = (action: string, actor: string, now: string, after: unknown) => q(d1())`INSERT INTO audit_events (id, entity, entity_id, action, actor, at, before, after)
  VALUES (${crypto.randomUUID()}, 'integration', 'instagram', ${action}, ${actor}, ${now}, NULL, ${JSON.stringify(after)})`;

// ---- Posts and the calendar --------------------------------------------------------------------------------------

/** One statement for a whole page. Links and figures already stored stay as they are. */
const savePosts = (media: IgMedia[], now: string) => q(d1())`INSERT INTO instagram_media (media_id, permalink, caption, media_type, media_product_type, timestamp, like_count, comments_count, ignored, synced_at)
  SELECT value ->> 'mediaId', value ->> 'permalink', value ->> 'caption', value ->> 'mediaType', value ->> 'mediaProductType', value ->> 'timestamp', value ->> 'likeCount', value ->> 'commentsCount', 0, ${now}
  FROM json_each(${JSON.stringify(media)}) WHERE true
  ON CONFLICT(media_id) DO UPDATE SET permalink = excluded.permalink, caption = excluded.caption, media_type = excluded.media_type, media_product_type = excluded.media_product_type,
    like_count = excluded.like_count, comments_count = excluded.comments_count, ignored = 0, synced_at = excluded.synced_at`;

/** Videos before `from` only get a link to the card of their day, when each is the only one of it. Cards are never changed. */
function linkHistory(from: string, now: string) {
  const day = `date(substr(timestamp, 1, 19), '+7 hours')`;
  return [
    d1().prepare(`UPDATE instagram_media SET content_id = NULL, matched_by = NULL, matched_at = NULL WHERE matched_by = 'day'
      AND NOT EXISTS (SELECT 1 FROM content_items c WHERE c.id = instagram_media.content_id AND c.production_status = 'published' AND c.published_at = ${day})`).bind(),
    d1().prepare(`WITH reels AS (SELECT media_id, content_id, ${day} AS day FROM instagram_media WHERE ignored = 0 AND (media_product_type = 'REELS' OR (media_product_type IS NULL AND media_type = 'VIDEO'))),
        cards AS (SELECT id, published_at AS day FROM content_items WHERE type = 'reel' AND production_status = 'published' AND published_at < ?1),
        pairs AS (SELECT min(media_id) AS media, min(id) AS card FROM reels JOIN cards USING (day) GROUP BY day HAVING count(*) = 1 AND min(content_id) IS NULL)
      UPDATE instagram_media SET content_id = (SELECT card FROM pairs WHERE pairs.media = instagram_media.media_id), matched_by = 'day', matched_at = ?2
      WHERE media_id IN (SELECT media FROM pairs WHERE card NOT IN (SELECT content_id FROM instagram_media WHERE content_id IS NOT NULL))`).bind(from, now),
  ];
}

/** The card made from a post always has the same id, so it is never made twice. */
async function cardIdOf(mediaId: string) {
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('instagram:' + mediaId)))].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const beginning = (caption: string | null) => (caption ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

const posts: Work = async ({ conn, token }, state) => {
  const db = getDb(), { day: today, hour } = phuket(Date.now());
  // The plan first: what stood on a day that ended counts as published, then the facts correct it.
  const items = await catchUpSchedule(await db.select().from(contentItems), today);
  const now = new Date().toISOString();
  const latest = await readLatest(token, conn.accountId!);
  if (!latest.media.length) throw new InstagramError('other', 'Instagram не показал ни одной публикации. Календарь не менялся.');
  // Old posts are read once, a page per run.
  let old: Page | null = null;
  if (state.older) old = await readOlder(token, conn.accountId!, state.older).catch(e => { if (e instanceof InstagramError && e.trouble === 'other') return null; throw e; });
  const older = state.older === null ? null : !old ? latest.next : old.media.some(m => m.timestamp < addDays(today, -HISTORY)) ? null : old.next;
  await run([
    savePosts([...latest.media, ...(old?.media ?? [])], now),
    latest.followers !== null && q(d1())`INSERT INTO instagram_account_daily (day, followers) VALUES (${today}, ${latest.followers}) ON CONFLICT(day) DO UPDATE SET followers = excluded.followers`,
  ]);

  const closed = addDays(today, hour >= DAY_OVER ? -1 : -2);
  const from = later(later(START, addDays(today, -ASSUMED)), earlier(addDays(today, -WINDOW), state.checked ? addDays(state.checked, -1) : START));
  const [events, media, settings] = await Promise.all([
    db.select().from(statusEvents).where(and(gte(statusEvents.at, addDays(today, -ASSUMED - 5)), or(eq(statusEvents.toStatus, 'published'), eq(statusEvents.fromStatus, 'published')))).orderBy(statusEvents.at),
    db.select().from(instagramMedia).where(and(eq(instagramMedia.ignored, 0), or(gte(instagramMedia.timestamp, addDays(from, -1)), and(eq(instagramMedia.matchedBy, 'plan'), gte(instagramMedia.timestamp, addDays(today, -ASSUMED)))))),
    db.select().from(appSettings).where(inArray(appSettings.key, [PLAN_SETTINGS_KEY, DAY_SLOTS_KEY])),
  ]);

  // Cards: who marked them, what stage they came from, did a person take «Выложено» back.
  const site = (actor: string | undefined) => actor === AUTO_ACTOR || actor === INSTAGRAM;
  const marks = new Map<string, { by?: string; stage?: string; takenBackAt?: string }>();
  for (const e of events) {
    const m = marks.get(e.contentId) ?? {};
    if (e.toStatus !== 'published') { if (!site(e.actor)) m.takenBackAt = e.at; } else { m.by = e.actor; if (e.fromStatus && e.fromStatus !== 'published') m.stage = e.fromStatus; }
    marks.set(e.contentId, m);
  }
  const byId = new Map(items.map(i => [i.id, i]));
  const cards: Card[] = items.filter(i => i.type === 'reel').map(i => ({
    id: i.id, member: i.primaryMember, title: i.title, places: normalizeShootValues(i.places), status: i.productionStatus, publishedAt: i.publishedAt, createdAt: i.createdAt,
    mark: i.productionStatus !== 'published' ? null : site(marks.get(i.id)?.by) ? 'site' : 'person', takenBackAt: marks.get(i.id)?.takenBackAt ?? null, fromPost: i.createdBy === INSTAGRAM,
  }));

  // What the plan had: for today until something is out, for a day that ended the card counted at its end.
  const setting = (key: string) => settings.find(s => s.key === key)?.value;
  const held = heldDays(parseDaySlots(setting(DAY_SLOTS_KEY)), items, today, state.empty);
  const slots: Record<string, Slot> = {};
  for (let d = from; d <= today; d = addDays(d, 1)) {
    const counted = cards.find(c => c.publishedAt === d && c.status === 'published' && marks.get(c.id)?.by === AUTO_ACTOR);
    const slot = counted ? { id: counted.id, member: counted.member } : state.slots[d] ?? (held[d] ? { id: null, member: held[d] } : null);
    if (slot) slots[d] = slot;
  }
  if (!cards.some(c => c.status === 'published' && c.publishedAt === today)) {
    let plan: unknown = null; try { plan = JSON.parse(setting(PLAN_SETTINGS_KEY) ?? 'null'); } catch { /* defaults */ }
    const s = publishPlan(items, today, { ...mergePlan(plan), heldDays: held }, 1)[0];
    slots[today] = { id: s.itemId, member: s.member };
  }

  // Posts: one deleted the same day never counted and is put aside; deleted and posted again later, it keeps its first day.
  const reels = media.filter(isReel), live = (m: { syncedAt: string }) => m.syncedAt === now;
  const seenFrom = latest.media.reduce((a, m) => earlier(a, m.timestamp), latest.media[0].timestamp);
  const first = new Map<string, typeof reels[number]>(), out = new Set<string>(), aside: string[] = [];
  for (const m of reels) if (!live(m) && m.timestamp >= seenFrom) {
    const again = beginning(m.caption).length > 20 && reels.find(x => live(x) && x.timestamp > m.timestamp && beginning(x.caption) === beginning(m.caption));
    if (phuket(timeOf(m.timestamp)).day > closed) { out.add(m.mediaId); aside.push(m.mediaId); } else if (again) { first.set(again.mediaId, m); out.add(m.mediaId); }
  }
  const list: Post[] = reels.filter(m => !out.has(m.mediaId)).map(m => {
    const f = first.get(m.mediaId), t = timeOf((f ?? m).timestamp), link = m.contentId ? m : f;
    return { id: m.mediaId, at: new Date(t).toISOString(), ...phuket(t), caption: m.caption ?? '', cardId: link?.contentId ?? null, proven: !!link?.contentId && link.matchedBy !== 'plan' };
  });

  const r = arrange({ posts: list, cards, slots, from, closed });

  // Store: links that changed come off first, then cards, then new links. A run cut off in between is simply finished by the next one.
  const rowOf = new Map(reels.map(m => [m.mediaId, m]));
  const want = new Map(r.out.map(o => {
    const m = rowOf.get(o.post)!, same = m.contentId === o.card && m.matchedBy !== 'plan';
    return [o.post, { card: o.card, by: cards.find(c => c.id === o.card)!.mark === 'person' ? 'person' : !o.proven ? 'plan' : same ? m.matchedBy! : 'text' }] as const;
  }));
  const made: { id: string; post: string; day: string; member: string }[] = [];
  for (const c of r.create) {
    const id = await cardIdOf(c.post), known = byId.get(id);
    if (known?.productionStatus === 'cancelled' && !site(known.updatedBy)) continue; // a person did not want it
    made.push({ id, ...c }); want.set(c.post, { card: id, by: 'text' });
  }
  const links = [...want].filter(([id, w]) => rowOf.get(id)!.contentId !== w.card || rowOf.get(id)!.matchedBy !== w.by).map(([media, w]) => ({ media, ...w }));
  const loose = reels.filter(m => m.contentId && want.get(m.mediaId)?.card !== m.contentId).map(m => m.mediaId);
  const keep = <T>(days: Record<string, T>) => Object.fromEntries(Object.entries(days).filter(([d]) => d < from && d >= addDays(today, -ASSUMED)));
  const next: InstagramState = { ...state, checked: today, slots: { ...keep(state.slots), ...slots }, empty: { ...keep(state.empty), ...r.empty }, older };
  const sql = q(d1());
  await run([
    loose.length + links.length > 0 && sql`UPDATE instagram_media SET content_id = NULL, matched_by = NULL, matched_at = NULL
      WHERE media_id IN (SELECT value FROM json_each(${JSON.stringify(loose)})) OR content_id IN (SELECT value ->> 'card' FROM json_each(${JSON.stringify(links)}))`,
    aside.length > 0 && sql`UPDATE instagram_media SET ignored = 1 WHERE media_id IN (SELECT value FROM json_each(${JSON.stringify(aside)}))`,
    JSON.stringify(next) !== JSON.stringify(state) && saveState(next, now),
  ]);

  const publish = r.out.filter(o => byId.get(o.card)!.productionStatus !== 'published' || byId.get(o.card)!.publishedAt !== o.day);
  const back = r.back.filter(b => !made.some(c => c.id === b.card));
  for (const b of back) {
    const i = byId.get(b.card)!, taken = publish.find(o => o.day === b.day);
    await applyStatusChange(d1(), {
      id: i.id, revision: i.revision, from: 'published', to: i.createdBy === INSTAGRAM ? 'cancelled' : marks.get(i.id)?.stage ?? 'editing', publishedAt: null, previousPublishedAt: i.publishedAt, actor: INSTAGRAM,
      comment: b.other ? 'В этот день вышел другой ролик' : 'В этот день в Instagram ничего не вышло',
      replan: (taken && later(byId.get(taken.card)!.plannedPublishDate ?? '', today)) || null, // it takes the place of the one that came out instead
    }, now);
  }
  for (const o of publish) {
    const i = byId.get(o.card)!;
    await applyStatusChange(d1(), { id: i.id, revision: i.revision, from: i.productionStatus, to: 'published', publishedAt: o.day, previousPublishedAt: i.publishedAt, actor: INSTAGRAM, comment: 'Вышел в Instagram' }, now);
  }
  for (const c of made) {
    const known = byId.get(c.id);
    if (!known) await applyContentCreate(d1(), { id: c.id, type: 'reel', title: headline(rowOf.get(c.post)!.caption) ?? 'Ролик без подписи', description: '', primaryMember: c.member, shootId: null, places: '', plannedPublishDate: c.day, driveUrl: '', productionStatus: 'approved', actor: INSTAGRAM }, [], now);
    if (known?.productionStatus !== 'published' || known.publishedAt !== c.day) await applyStatusChange(d1(), { id: c.id, revision: known?.revision ?? 1, from: known?.productionStatus ?? 'approved', to: 'published', publishedAt: c.day, previousPublishedAt: known?.publishedAt ?? null, actor: INSTAGRAM, comment: 'Вышел в Instagram' }, now);
  }
  await run([
    links.length > 0 && sql`UPDATE instagram_media SET content_id = l.value ->> 'card', matched_by = l.value ->> 'by', matched_at = ${now} FROM json_each(${JSON.stringify(links)}) l
      WHERE media_id = l.value ->> 'media' AND EXISTS (SELECT 1 FROM content_items c WHERE c.id = l.value ->> 'card' AND c.production_status = 'published')`,
    ...(state.checked !== today || old ? linkHistory(from, now) : []),
  ]);
  if (back.length || publish.length || made.length || JSON.stringify(next.empty) !== JSON.stringify(state.empty)) await resyncPublishDates(INSTAGRAM, today);
  return { more: !!older };
};
export const checkPosts = () => guarded('posts', posts);

// ---- Figures -----------------------------------------------------------------------------------------------------

/** 50 requests go into one call: 3 per video, 3 per day of the account. */
const PER_CALL = 16, CALLS = 2, HOUR = 3_600_000;

const figures: Work = async ({ conn, token }, state) => {
  const db = getDb(), sql = q(d1()), at = Date.now(), now = new Date(at).toISOString(), today = phuket(at).day, yesterday = addDays(today, -1);

  // The account by day. Instagram completes a day within two days, so each is asked for on three days in a row; old ones once.
  const span = (a: string, b: string) => { const days: string[] = []; for (let d = a; d <= b && days.length < PER_CALL; d = addDays(d, 1)) days.push(d); return days; };
  const known = state.days ?? { first: addDays(today, -ACCOUNT_DAYS), from: today, to: yesterday };
  const days = !state.days || known.to >= yesterday ? (known.from > known.first ? span(later(known.first, addDays(known.from, -PER_CALL)), addDays(known.from, -1)) : []) : span(addDays(known.to, -2), yesterday);
  if (days.length) {
    const answers = await readMany(token, days.flatMap(d => accountRequests(conn.accountId!, d)));
    const read = days.map((day, i) => ({ day, ...readDay(answers.slice(i * 3, i * 3 + 3)) }));
    state = { ...state, days: { ...known, from: earlier(known.from, days[0]), to: later(known.to, days[days.length - 1]) } };
    await run([
      sql`INSERT INTO instagram_account_daily (day, views, reach, reach_followers, reach_non_followers, interactions, follows, unfollows, profile_taps)
        SELECT value ->> 'day', value ->> 'views', value ->> 'reach', value ->> 'reachFollowers', value ->> 'reachNonFollowers', value ->> 'interactions', value ->> 'follows', value ->> 'unfollows', value ->> 'profileTaps'
        FROM json_each(${JSON.stringify(read)}) WHERE true
        ON CONFLICT(day) DO UPDATE SET views = coalesce(excluded.views, views), reach = coalesce(excluded.reach, reach), reach_followers = coalesce(excluded.reach_followers, reach_followers),
          reach_non_followers = coalesce(excluded.reach_non_followers, reach_non_followers), interactions = coalesce(excluded.interactions, interactions), follows = coalesce(excluded.follows, follows),
          unfollows = coalesce(excluded.unfollows, unfollows), profile_taps = coalesce(excluded.profile_taps, profile_taps)`,
      saveState(state, now),
    ]);
  }

  // Videos: fresh ones every six hours, up to two weeks daily, older ones weekly. Those never asked for go first, newest first.
  const rows = await db.select({ mediaId: instagramMedia.mediaId, timestamp: instagramMedia.timestamp, insightsAt: instagramMedia.insightsAt, mediaType: instagramMedia.mediaType, mediaProductType: instagramMedia.mediaProductType })
    .from(instagramMedia).where(and(eq(instagramMedia.ignored, 0), gte(instagramMedia.timestamp, addDays(today, -HISTORY))));
  const every = (day: string) => (day >= addDays(today, -3) ? 6 : day >= addDays(today, -14) ? 24 : 168) * HOUR - HOUR / 2;
  const due = rows.filter(m => isReel(m) && (!m.insightsAt || at - Date.parse(m.insightsAt) >= every(phuket(timeOf(m.timestamp)).day)))
    .sort((a, b) => Number(!!a.insightsAt) - Number(!!b.insightsAt) || b.timestamp.localeCompare(a.timestamp));
  for (let i = 0; i < Math.min(due.length, CALLS * PER_CALL); i += PER_CALL) {
    const part = due.slice(i, i + PER_CALL);
    const answers = await readMany(token, part.flatMap(m => reelRequests(m.mediaId)));
    const read = JSON.stringify(part.map((m, k) => ({ id: m.mediaId, ...readReel(answers.slice(k * 3, k * 3 + 3)) })));
    await run([
      sql`UPDATE instagram_media SET views = coalesce(f.value ->> 'views', views), reach = coalesce(f.value ->> 'reach', reach), shares = coalesce(f.value ->> 'shares', shares), saves = coalesce(f.value ->> 'saves', saves),
        reposts = coalesce(f.value ->> 'reposts', reposts), avg_watch_ms = coalesce(f.value ->> 'avgWatchMs', avg_watch_ms), skip_rate = coalesce(f.value ->> 'skipRate', skip_rate), insights_at = ${now}
        FROM json_each(${read}) f WHERE media_id = f.value ->> 'id'`,
      sql`INSERT INTO instagram_media_daily (media_id, day, views, reach, likes, comments, shares, saves)
        SELECT m.media_id, ${today}, f.value ->> 'views', f.value ->> 'reach', m.like_count, m.comments_count, f.value ->> 'shares', f.value ->> 'saves'
        FROM json_each(${read}) f JOIN instagram_media m ON m.media_id = f.value ->> 'id' WHERE f.value ->> 'views' IS NOT NULL
        ON CONFLICT(media_id, day) DO UPDATE SET views = excluded.views, reach = excluded.reach, likes = excluded.likes, comments = excluded.comments, shares = excluded.shares, saves = excluded.saves`,
    ]);
  }
  return { more: due.length > CALLS * PER_CALL || (!!state.days && state.days.from > state.days.first) };
};
export const collectFigures = () => guarded('figures', figures);

// ---- Hourly run --------------------------------------------------------------------------------------------------

/** When Cloudflare last started the site by itself. The connection page shows it: before there is a key, nothing else tells that the hourly runs work. */
const RUN_KEY = 'hourly_run';
export async function hourly(scheduledTime: number): Promise<Outcome> {
  const now = new Date().toISOString();
  try {
    await run([q(d1())`INSERT INTO app_settings (key, value, updated_at, updated_by, revision) VALUES (${RUN_KEY}, ${now}, ${now}, ${AUTO_ACTOR}, 1)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by, revision = revision + 1`]);
  } catch { /* the check itself matters more */ }
  return new Date(scheduledTime).getUTCMinutes() < 30 ? checkPosts() : collectFigures();
}
export async function lastRun(): Promise<string | null> {
  const [row] = await getDb().select({ at: appSettings.value }).from(appSettings).where(eq(appSettings.key, RUN_KEY)).limit(1);
  return row?.at ?? null;
}
