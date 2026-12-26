// The hourly look at Instagram on a real local D1 (Miniflare) with a stand-in for Meta and a clock of its own, day by day from 26 Dec 2026:
// another video went out, nothing went out, posted after midnight, Meta down, a key that does not fit, repeated runs, figures without zeros.
// Then once more from 26 Dec with the connection made only on 15 Jan.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const stub = fileURLToPath(new URL('./stubs/cloudflare-workers.mjs', import.meta.url));
const out = await build({
  stdin: { contents: ['instagram-sync', 'resync', 'content-writes', 'plan-settings', 'integrations/instagram-schema', 'backup'].map(f => `export * from './lib/${f}.ts';`).join('\n') + "\nexport { publishPlan } from './lib/publish-plan.ts'; export { getDb } from './db'; export { contentItems } from './db/schema';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022',
  plugins: [{ name: 'cf', setup(b) { b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: stub })); } }],
});
const file = new URL('../node_modules/.cache/instagram_sync.mjs', import.meta.url);
mkdirSync(new URL('.', file), { recursive: true }); writeFileSync(file, out.outputFiles[0].text);
const S = await import(file.href + '?' + Date.now());

// The database as it is on the site: every migration but the new one, and wrangler's list of them.
const mf = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("") } }', d1Databases: ['DB', 'NEW'] });
let d1 = await mf.getD1Database('DB');
const fresh = await mf.getD1Database('NEW');
const files = readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort();
const apply = async (db, f) => { for (const s of readFileSync('drizzle/' + f, 'utf8').split('--> statement-breakpoint')) if (s.trim()) await db.prepare(s).run(); };
for (const f of files) { await apply(fresh, f); if (f !== S.MIGRATION) await apply(d1, f); }
await d1.prepare('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)').run();
globalThis.__TEST_ENV__ = { DB: d1, SESSION_SECRET: 's'.repeat(40) };

// A clock that is set by hand, times in Phuket.
const RealDate = Date; let clock = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(clock++); } static now() { return clock++; } };
const utc = t => RealDate.parse(t + ':00+07:00'), at = t => { clock = utc(t); };

// Meta: what the site is allowed to ask, and nothing else.
const KEY = 'EAA' + 'k'.repeat(60), ID = '17841400000000000';
const meta = { posts: [], down: null, name: 'gosthome_phuket', refuse: /$^/, figures: {}, calls: 0 };
const publish = (id, t, caption, o = {}) => meta.posts.push({ id, caption, timestamp: new RealDate(utc(t)).toISOString().replace('.000Z', '+0000'), media_type: 'VIDEO', media_product_type: 'REELS', permalink: `https://www.instagram.com/reel/${id}/`, like_count: 5, comments_count: 1, ...o });
const feed = (limit, after = 0) => { const all = [...meta.posts].sort((a, b) => b.timestamp.localeCompare(a.timestamp)), end = after + limit; return { data: all.slice(after, end), paging: { cursors: { after: String(end) }, ...(end < all.length ? { next: 'https://graph.facebook.com/next' } : {}) } }; };
const denied = (code, message, status = 400) => ({ status, body: { error: { code, message } } });
function answer(path, p) {
  const [, metric] = /insights/.test(path) ? [0, p.get('metric')] : [];
  if (metric && meta.refuse.test(metric)) return denied(10, 'no permission', 403);
  if (path === 'me/assigned_instagram_accounts') return { status: 200, body: { data: [{ id: ID, username: meta.name }] } };
  if (path === 'debug_token') return { status: 200, body: { data: { expires_at: 0 } } };
  if (path === ID) return { status: 200, body: { id: ID, followers_count: 3509, media: feed(50) } };
  if (path === ID + '/media') return { status: 200, body: feed(Number(p.get('limit')), Number(p.get('after') ?? 0)) };
  if (path === ID + '/insights') return { status: 200, body: p.get('breakdown')
    ? { data: [{ name: metric, total_value: { breakdowns: [{ results: [{ dimension_values: ['FOLLOWER'], value: 7 }, { dimension_values: ['NON_FOLLOWER'], value: 3 }] }] } }] }
    : { data: metric.split(',').filter(m => m !== 'profile_links_taps').map(name => ({ name, total_value: { value: 100 } })) } };
  const [, media] = /^(\w+)\/insights$/.exec(path) ?? [];
  if (media) return metric === 'reposts' ? denied(100, 'metric is not available for this media') : { status: 200, body: { data: metric.split(',').map(name => ({ name, values: [{ value: name === 'reels_skip_rate' ? 0.42 : meta.figures[media] ?? 1000 }] })) } };
  return denied(100, 'unknown path ' + path);
}
globalThis.fetch = async (url, init = {}) => {
  meta.calls++;
  const u = new URL(String(url)), p = init.method === 'POST' ? init.body : u.searchParams;
  assert.equal(u.origin + u.pathname.slice(0, 7), 'https://graph.facebook.com/v27.0/');
  if (meta.down === 'network') throw new Error('connect failed');
  if (meta.down) return Response.json({ error: meta.down }, { status: 400 });
  if (p.get('access_token') !== KEY) return Response.json({ error: { code: 190, message: `Bad token ${p.get('access_token')}` } }, { status: 400 });
  const path = u.pathname.slice(7);
  if (path === '') {
    const batch = JSON.parse(p.get('batch')); assert.ok(batch.length <= 50);
    return Response.json(batch.map(b => { const v = new URL('https://x/' + b.relative_url), a = answer(v.pathname.slice(1), v.searchParams); return { code: a.status, body: JSON.stringify(a.body) }; }));
  }
  const a = answer(path, p); return Response.json(a.body, { status: a.status });
};

// ---- Helpers -----------------------------------------------------------------------------------------------------
const all = async (t, ...b) => (await d1.prepare(t).bind(...b).all()).results;
const one = async (t, ...b) => (await all(t, ...b))[0];
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const card = async (member, title, status = 'editing', out = null) => { const id = uuid(); await d1.prepare(`INSERT INTO content_items (id, type, title, description, primary_member, places, planned_publish_date, published_at, production_status, drive_url, created_at, created_by, updated_at, updated_by, revision)
  VALUES (?, 'reel', ?, '', ?, '', ?, ?, ?, '', '2026-12-10T00:00:00.000Z', 'T', '2026-12-10T00:00:00.000Z', 'T', 1)`).bind(id, title, member, out, out, out ? 'published' : status).run(); return id; };
const get = id => one('SELECT * FROM content_items WHERE id = ?', id);
const on = async day => all("SELECT * FROM content_items WHERE type = 'reel' AND production_status = 'published' AND published_at = ?", day);
const planned = async day => one("SELECT * FROM content_items WHERE type = 'reel' AND production_status NOT IN ('published', 'cancelled') AND planned_publish_date = ?", day);
const dates = async () => Object.fromEntries((await all("SELECT title, planned_publish_date d FROM content_items WHERE production_status NOT IN ('published', 'cancelled')")).map(r => [r.title, r.d]));
const link = async post => one('SELECT content_id, matched_by FROM instagram_media WHERE media_id = ?', post);
const conn = () => one("SELECT * FROM integration_connections WHERE provider = 'instagram'");
/** Everything a run could change, one line each. */
const picture = async () => [
  ...(await all('SELECT id, revision r, production_status s, published_at o, planned_publish_date p FROM content_items ORDER BY id')).map(c => [c.id.slice(-4), c.r, c.s, c.o, c.p].join(' ')),
  ...(await all('SELECT media_id m, content_id c, matched_by b, ignored i FROM instagram_media ORDER BY media_id')).map(m => [m.m, m.c?.slice(-4), m.b, m.i].join(' ')),
  'audit ' + (await one('SELECT count(*) n FROM audit_events')).n, 'history ' + (await one('SELECT count(*) n FROM status_events')).n,
];
const still = async (was, why) => { const now = await picture(); assert.deepEqual(now.filter(x => !was.includes(x)), [], why); assert.equal(now.length, was.length, why); };
const check = async t => { at(t); const r = await S.checkPosts(); assert.equal(r.error, undefined); return r; };
/** Runs again an hour later: nothing may change any more. */
const settled = async t => { const was = await picture(); await check(t); await still(was, 'a repeated run changes nothing: ' + t); };
const word = title => title.split(' ').pop();

// ---- The calendar on 26 Dec 2026 ---------------------------------------------------------------------------------
at('2026-12-26T09:00');
const past = ['Лиза', 'Андрей', 'Лиза', 'Александр', 'Андрей', 'Лиза', 'Юля', 'Александр', 'Лиза'];
for (const [k, m] of past.entries()) { const day = `2026-12-${17 + k}`; await card(m, `Старый ролик ${k}`, 'editing', day); publish('old' + k, day + 'T14:00', `Подпись ${k}`); }
await card('Юля', 'Кадр двенадцатый', 'editing', '2026-11-20');
publish('nov1', '2026-11-20T10:00', 'Первый за день'); publish('nov2', '2026-11-20T18:00', 'Второй за день'); // two on that day: no telling which
for (let k = 0; k < 60; k++) publish('archive' + k, new RealDate(utc('2026-10-31T12:00') - k * 5 * 864e5 + 7 * 36e5).toISOString().slice(0, 16), 'Архив');
const PLACES = 'Kamala Surin Rawai Chalong Karon Patong Kathu Layan Thalang Promthep Makham Sakhu Bangla Freedom Nakalay Yamu Paradise Koktanod Siray Wichit'.split(' ');
const members = { 'Юля': 6, 'Лиза': 10, 'Марк': 4, 'Андрей': 6, 'Лада': 0, 'Александр': 4 };
const fill = async () => {
  for (const [k, place] of PLACES.entries()) await card(['Лиза', 'Андрей', 'Юля', 'Александр', 'Марк'][k % 5], 'Обзор ' + place, ['approved', 'planned', 'editing', 'editing', 'shot'][k % 5]); // one stage per actor: a readier video goes first by the rules of the plan
  await S.applySettingsSave(d1, { key: 'plan', value: JSON.stringify({ reelsPerMonth: 30, youtubePerMonth: 2, yuliaIntervalDays: 3, members }), revision: 0, actor: 'T', before: null });
  await S.resyncPublishDates('T');
};
await fill();

// ---- Before it is connected: nothing is asked and nothing changes ------------------------------------------------
let was = await picture();
assert.deepEqual([await S.checkPosts(), await S.collectFigures(), meta.calls], [{ connected: false, more: false }, { connected: false, more: false }, 0]);
// The runs by schedule leave their time also without a key, whichever half it is.
assert.equal(await S.lastRun(), null);
for (const t of ['2026-12-26T09:05', '2026-12-26T09:35']) { at(t); assert.deepEqual(await S.hourly(utc(t)), { connected: false, more: false }); assert.equal((await S.lastRun()).slice(0, 16), new RealDate(utc(t)).toISOString().slice(0, 16)); }
await still(was, 'not connected');
// The new tables are there now, exactly as the migration makes them, and wrangler will not add them again.
const shape = async db => Object.fromEntries(await Promise.all(['instagram_media', 'instagram_media_daily', 'instagram_account_daily'].map(async t => [t, (await db.prepare(`PRAGMA table_info(${t})`).all()).results])));
assert.deepEqual(await shape(d1), await shape(fresh));
const plain = t => t.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').replace(/; ?$/, '').trim();
assert.deepEqual(S.STATEMENTS.map(plain), readFileSync('drizzle/' + S.MIGRATION, 'utf8').split('--> statement-breakpoint').map(plain), 'the code and the migration are the same');
assert.deepEqual((await all('SELECT name FROM d1_migrations')).map(r => r.name), [S.MIGRATION]);

// ---- Keys that do not fit are refused, with a reason and without the key -----------------------------------------
const refused = async (key, text) => { await assert.rejects(S.connectInstagram(key, 'Данил'), e => { assert.match(e.message, text); assert.ok(!e.message.includes(key)); return true; }); assert.equal(await conn(), undefined); };
await refused('IG' + 'x'.repeat(60), /60 дней/);
await refused('EAA' + 'z'.repeat(60), /не принял этот ключ/);
meta.name = 'somebody_else'; await refused(KEY, /@somebody_else, а нужен от @gosthome_phuket/); meta.name = 'gosthome_phuket';
meta.refuse = /reach/; await refused(KEY, /нет права на статистику/); meta.refuse = /$^/;
await S.connectInstagram(KEY, 'Данил');
assert.equal((await conn()).account_name, 'gosthome_phuket'); assert.ok(!(await conn()).token_cipher.includes(KEY)); assert.equal((await conn()).token_expires_at, null);

// ---- 26 Dec: old videos get links by day, the calendar stands still ----------------------------------------------
let before = await dates();
await check('2026-12-26T12:05');
assert.deepEqual(await dates(), before);
assert.deepEqual([(await link('old8')).matched_by, (await link('nov1')).content_id, (await link('nov2')).content_id], ['day', null, null]);
assert.equal((await one("SELECT count(*) n FROM instagram_media WHERE matched_by = 'day'")).n, past.length);
assert.equal((await one('SELECT count(*) n FROM instagram_media')).n, 50, 'the first page');
await check('2026-12-26T13:05'); assert.equal((await one('SELECT count(*) n FROM instagram_media')).n, meta.posts.length, 'then the older ones, once');
await settled('2026-12-26T14:05');
assert.ok((await conn()).last_sync_at.startsWith('2026-12-26T07:05'));

// The planned video came out, the caption says nothing about it: it is marked, the other days stay.
let plan = await planned('2026-12-26');
publish('p26', '2026-12-26T18:00', 'Сколько стоит жизнь на острове?');
before = await dates(); delete before[plan.title];
await check('2026-12-26T18:05');
assert.deepEqual([(await get(plan.id)).published_at, (await link('p26'))], ['2026-12-26', { content_id: plan.id, matched_by: 'plan' }]);
assert.deepEqual(await dates(), before, 'nobody else moves');
await settled('2026-12-26T19:05');

// ---- 27 Dec: another video of the same actor came out ------------------------------------------------------------
plan = await planned('2026-12-27');
let other = await one("SELECT * FROM content_items WHERE primary_member = ? AND id <> ? AND production_status NOT IN ('published', 'cancelled') ORDER BY planned_publish_date", plan.primary_member, plan.id);
publish('p27', '2026-12-27T17:00', `Любимое место: ${word(other.title)} на юге острова`);
before = await dates();
await check('2026-12-27T17:05');
assert.deepEqual((await on('2026-12-27')).map(c => c.id), [other.id]);
assert.deepEqual(await link('p27'), { content_id: other.id, matched_by: 'text' });
let after = await dates();
assert.equal(after[plan.title], before[other.title], 'the planned one takes the day of the one that came out');
assert.deepEqual({ ...after, [plan.title]: 0 }, (() => { const b = { ...before, [plan.title]: 0 }; delete b[other.title]; return b; })(), 'nobody else moves');
await settled('2026-12-27T18:05');

// ---- 28 Dec: the same, but late in the evening: the site had already counted the planned one at midnight ----------
plan = await planned('2026-12-28');
other = await one("SELECT * FROM content_items WHERE primary_member = ? AND id <> ? AND production_status NOT IN ('published', 'cancelled') ORDER BY planned_publish_date", plan.primary_member, plan.id);
await check('2026-12-28T23:05');
before = await dates();
publish('p28', '2026-12-28T23:30', `Обзор района ${word(other.title)}`);
await check('2026-12-29T00:05');
assert.deepEqual((await on('2026-12-28')).map(c => c.id), [other.id]);
after = await dates();
assert.deepEqual([(await get(plan.id)).production_status, after[plan.title]], [plan.production_status, before[other.title]], 'back to its stage, on the day of the one that came out');
delete before[other.title]; assert.deepEqual({ ...after, [plan.title]: 0 }, { ...before, [plan.title]: 0 });
assert.equal((await one('SELECT comment FROM status_events WHERE content_id = ? ORDER BY at DESC LIMIT 1', plan.id)).comment, 'В этот день вышел другой ролик');
await settled('2026-12-29T01:05');

// ---- 29 Dec: nothing came out ------------------------------------------------------------------------------------
plan = await planned('2026-12-29');
before = await dates();
await check('2026-12-30T00:05'); assert.deepEqual((await on('2026-12-29')).map(c => c.id), [plan.id], 'counted until the day is certainly over');
await check('2026-12-30T06:05');
assert.deepEqual([(await on('2026-12-29')).length, (await get(plan.id)).production_status], [0, plan.production_status]);
after = await dates();
assert.ok(after[plan.title] > '2026-12-30', 'back in the queue');
delete before[plan.title]; delete after[plan.title];
assert.deepEqual(after, before, 'the day stays with its actor, nobody moves');
assert.equal(JSON.parse((await one("SELECT value FROM app_settings WHERE key = 'day_slots'")).value).held['2026-12-29'], plan.primary_member);
await settled('2026-12-30T07:05');

// ---- 30–31 Dec: Meta is down. The site goes on as before and says why -------------------------------------------
const [p30, p31] = [await planned('2026-12-30'), await planned('2026-12-31')];
const mate = async p => one("SELECT * FROM content_items WHERE primary_member = ? AND id <> ? AND production_status NOT IN ('published', 'cancelled') ORDER BY planned_publish_date", p.primary_member, p.id);
const real30 = await mate(p30);
publish('p30', '2026-12-30T15:00', `Сегодня ${word(real30.title)}: что рядом`);
for (const [down, text] of [['network', /не отвечает/], [{ code: 4, message: 'limit' }, /ограничил/], [{ code: 2, message: 'oops' }, /временно не отвечает/], [{ code: 190, message: 'Session expired ' + KEY }, /Выпусти новый/], [{ code: 1000, message: 'Strange ' + KEY }, /Strange …/]]) {
  meta.down = down; was = await picture(); at('2026-12-30T16:05');
  const r = await S.checkPosts();
  assert.match(r.error, text); assert.ok(!r.error.includes(KEY)); assert.equal((await conn()).last_error, r.error);
  await still(was, 'nothing is changed without a full answer');
}
at('2026-12-31T08:05'); await S.checkPosts();
assert.deepEqual((await on('2026-12-30')).map(c => c.id), [p30.id], 'the day is counted by plan as before');
assert.ok((await conn()).last_sync_at.startsWith('2026-12-30T00:05'), 'the time of the last good look stays');
// An empty answer is not «nothing came out».
meta.down = null; const kept = meta.posts; meta.posts = []; was = await picture(); at('2026-12-31T08:35');
assert.match((await S.checkPosts()).error, /ни одной публикации/); await still(was, 'an empty list'); meta.posts = kept;
await check('2026-12-31T09:05');
assert.deepEqual([(await on('2026-12-30')).map(c => c.id), (await conn()).last_error], [[real30.id], null], 'the next good look puts it right');

// ---- 31 Dec, posted after midnight: it is still the video of 31 Dec ----------------------------------------------
const now31 = await planned('2026-12-31'), jan1 = await planned('2027-01-01');
assert.equal(now31.primary_member, p31.primary_member);
publish('p31', '2027-01-01T00:40', 'С Новым годом!');
await check('2027-01-01T01:05');
assert.deepEqual([(await on('2026-12-31')).map(c => c.id), (await on('2027-01-01')).length, (await planned('2027-01-01'))?.id], [[now31.id], 0, jan1?.id]);
await settled('2027-01-01T06:05');

// ---- 1 Jan: a person marked another card than the caption says: the person is right ------------------------------
const mine = await get(jan1.id), named = await mate(jan1);
publish('p01', '2027-01-01T12:00', `Прогулка по ${word(named.title)}`);
at('2027-01-01T12:10');
await S.applyStatusChange(d1, { id: mine.id, revision: mine.revision, from: mine.production_status, to: 'published', publishedAt: '2027-01-01', comment: '', actor: 'Данил', previousPublishedAt: null });
await S.resyncPublishDates('Данил');
await check('2027-01-01T13:05');
assert.deepEqual([(await on('2027-01-01')).map(c => c.id), await link('p01')], [[mine.id], { content_id: mine.id, matched_by: 'person' }]);
await settled('2027-01-01T14:05');

// ---- 2 Jan: only a name stood on the day: the post becomes a card of that actor ----------------------------------
// Everything still waiting is put away, so the plan has names only.
at('2027-01-02T08:00');
for (const c of await all("SELECT * FROM content_items WHERE production_status NOT IN ('published', 'cancelled')")) await S.applyStatusChange(d1, { id: c.id, revision: c.revision, from: c.production_status, to: 'cancelled', publishedAt: null, comment: '', actor: 'Данил', previousPublishedAt: null });
await S.resyncPublishDates('Данил');
const whose = async day => JSON.parse((await one("SELECT value FROM app_settings WHERE key = 'day_slots'")).value).days[day];
const name = await whose('2027-01-02');
publish('p02', '2027-01-02T12:00', '🏝 Как выбрать район?\nРассказываем #пхукет');
await check('2027-01-02T12:05');
const [made] = await on('2027-01-02');
assert.deepEqual([made.title, made.primary_member, made.created_by, (await link('p02')).content_id], ['Как выбрать район?', name, 'Instagram', made.id]);
await settled('2027-01-02T13:05');
// A run cut off before the link was stored is finished by the next one, without a second card.
await d1.prepare("UPDATE instagram_media SET content_id = NULL, matched_by = NULL WHERE media_id = 'p02'").run();
await check('2027-01-02T13:35'); assert.deepEqual([(await on('2027-01-02')).map(c => c.id), (await link('p02')).content_id], [[made.id], made.id]);
// A person does not want this card: it is not made again.
at('2027-01-02T14:00'); await S.applyStatusChange(d1, { id: made.id, revision: made.revision, from: 'published', to: 'cancelled', publishedAt: null, comment: '', actor: 'Данил', previousPublishedAt: made.published_at });
await check('2027-01-02T14:05'); assert.equal((await on('2027-01-02')).length, 0); await settled('2027-01-02T15:05');

// ---- 3–4 Jan: deleted and posted again the next day: the video keeps its first day -------------------------------
at('2027-01-03T08:00');
const [a, b] = [await card(await whose('2027-01-03'), 'Обзор Panwa'), await card(await whose('2027-01-04'), 'Обзор Ao Po')];
await S.resyncPublishDates('Данил');
publish('p03', '2027-01-03T12:00', 'Panwa: спокойный мыс на юго-востоке острова, где мало людей'); await check('2027-01-03T12:05');
assert.deepEqual((await on('2027-01-03')).map(c => c.id), [a]);
await check('2027-01-04T07:05');
meta.posts = meta.posts.filter(p => p.id !== 'p03');
publish('p03b', '2027-01-04T09:00', 'Panwa: спокойный мыс на юго-востоке острова, где мало людей'); publish('p04', '2027-01-04T18:00', 'Вечер');
await check('2027-01-04T18:05');
assert.deepEqual([(await on('2027-01-03')).map(c => c.id), (await on('2027-01-04')).map(c => c.id), (await link('p03b')).content_id, (await link('p03')).content_id], [[a], [b], a, null]);
await settled('2027-01-04T19:05');
// Deleted the same day it was posted: it never counted.
publish('gone', '2027-01-05T10:00', 'Ошибка'); await check('2027-01-05T10:05'); assert.equal((await on('2027-01-05')).length, 1);
meta.posts = meta.posts.filter(p => p.id !== 'gone'); await check('2027-01-05T11:05'); await check('2027-01-06T06:05'); assert.equal((await on('2027-01-05')).length, 0);
await settled('2027-01-06T07:05');

// ---- Figures -----------------------------------------------------------------------------------------------------
at('2027-01-06T08:35');
let runs = 0; for (let more = true; more; runs++) { const r = await S.collectFigures(); assert.equal(r.error, undefined); more = r.more; }
assert.ok(runs > 1 && runs < 12, 'in portions: ' + runs);
const m = await one("SELECT * FROM instagram_media WHERE media_id = 'p04'");
assert.deepEqual([m.views, m.reach, m.saves, m.shares, m.avg_watch_ms, m.reposts], [1000, 1000, 1000, 1000, 1000, null], 'a refused figure is empty, not zero');
assert.ok(Math.abs(m.skip_rate - 42) < 1e-6, 'percent');
assert.deepEqual(await one("SELECT views, likes, comments FROM instagram_media_daily WHERE media_id = 'p04' AND day = '2027-01-06'"), { views: 1000, likes: 5, comments: 1 });
assert.equal((await one('SELECT count(*) n FROM instagram_media WHERE insights_at IS NULL AND ignored = 0 AND timestamp >= ?', '2026-04-12')).n, 0);
const days = await all('SELECT * FROM instagram_account_daily ORDER BY day');
assert.deepEqual([days[0].day, days.filter(d => d.views === 100).length], ['2026-10-08', 90], 'ninety days back, today not yet');
assert.deepEqual([days[5].reach_followers, days[5].reach_non_followers, days[5].follows, days[5].unfollows, days[5].profile_taps], [7, 3, 7, 3, null]);
assert.equal(days.at(-1).followers, 3509);
// Nothing is due right after: Meta is not asked at all. Six hours later only the fresh videos are.
let calls = meta.calls; await S.collectFigures(); assert.equal(meta.calls, calls);
meta.figures.p04 = 2500; at('2027-01-06T14:35'); await S.collectFigures();
assert.equal(meta.calls, calls + 1); assert.equal((await one("SELECT views FROM instagram_media_daily WHERE media_id = 'p04' AND day = '2027-01-06'")).views, 2500, 'the last figure of the day');
// A refusal later on does not wipe what is known; the reason is shown, the calendar half is not affected.
meta.refuse = /./; at('2027-01-07T08:35'); const bad = await S.collectFigures(); assert.match(bad.error, /не хватает прав/);
assert.equal((await one("SELECT views FROM instagram_media WHERE media_id = 'p04'")).views, 2500);
await check('2027-01-07T09:05'); assert.match((await conn()).last_error, /не хватает прав/);
meta.refuse = /$^/; at('2027-01-07T09:35'); assert.equal((await S.collectFigures()).error, undefined); assert.equal((await conn()).last_error, null);
assert.equal((await one("SELECT count(*) n FROM instagram_account_daily WHERE day = '2027-01-06' AND views = 100")).n, 1);

// ---- Disconnected: the key is gone, the history stays; the backup holds figures and no key -----------------------
const stored = Object.fromEntries(await Promise.all(S.BACKUP_TABLES.map(async t => [t.name, (await all(`SELECT * FROM ${t.name}`)).length])));
assert.ok(stored.instagram_media_daily > 0 && stored.instagram_account_daily > 0);
await S.disconnectInstagram('Данил');
assert.deepEqual([(await conn()).token_cipher, (await S.checkPosts()).connected, (await one('SELECT count(*) n FROM instagram_media')).n], [null, false, stored.instagram_media]);

// ---- Connected only on 15 Jan: until then the days went by plan, all of them are put right at once ----------------
d1 = globalThis.__TEST_ENV__.DB = fresh; meta.posts = []; at('2026-12-26T09:00');
for (const [k, m] of past.entries()) { const day = `2026-12-${17 + k}`; await card(m, `Старый ролик ${k}`, 'editing', day); publish('was' + k, day + 'T14:00', `Подпись ${k}`); }
await fill();
const next = d => new RealDate(RealDate.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
const real = {}, passed = {}, names = []; let nothing, quiet = 0;
for (let d = '2026-12-26', k = 0; d <= '2027-01-14'; d = next(d), k++) {
  at(d + 'T09:00'); await S.catchUpSchedule(await S.getDb().select().from(S.contentItems)); // the site is open every day
  const p = await planned(d), out = Object.values(real);
  if (!p) { names.push(d); publish('d' + d, d + 'T17:00', `Без карточки ${k}`); continue; }
  if (k === 3) { nothing = p; continue; }
  // Every other day another video of the same actor goes out and nobody tells the site. When the day of that one comes, the passed over one goes out, with a caption that says nothing.
  const free = (await all("SELECT * FROM content_items WHERE primary_member = ? AND id <> ? AND production_status NOT IN ('published', 'cancelled') ORDER BY planned_publish_date", p.primary_member, p.id)).find(c => !out.includes(c.id));
  if (out.includes(p.id)) { real[d] = passed[p.id]; quiet++; publish('d' + d, d + 'T17:00', 'Гуляем по острову'); continue; }
  if (k % 2 && free) passed[free.id] = p.id;
  const it = k % 2 && free ? free : p;
  real[d] = it.id; publish('d' + d, d + 'T17:00', `Гуляем по острову: ${word(it.title)} и вокруг`);
}
assert.ok(quiet >= 2, 'videos that changed places: ' + quiet);
at('2027-01-15T12:00'); await S.catchUpSchedule(await S.getDb().select().from(S.contentItems));
const wrong = []; for (const [d, id] of Object.entries(real)) if ((await on(d))[0]?.id !== id) wrong.push(d); assert.ok(wrong.length >= 3, 'the plan alone is wrong: ' + wrong);
await S.connectInstagram(KEY, 'Данил'); for (let more = true; more;) { const r = await S.checkPosts(); assert.equal(r.error, undefined); more = r.more; }
for (const [d, id] of Object.entries(real)) assert.deepEqual((await on(d)).map(c => c.id), [id], d);
for (const d of names) assert.deepEqual((await on(d)).map(c => c.created_by), ['Instagram'], d + ' had only a name');
assert.equal((await on('2026-12-29')).length, 0); assert.equal((await get(nothing.id)).production_status === 'published', Object.values(real).includes(nothing.id));
assert.equal((await one("SELECT count(*) n FROM content_items WHERE production_status = 'published' AND published_at BETWEEN '2026-12-26' AND '2027-01-14'")).n, 19, 'one per day, nothing twice');
await settled('2027-01-15T13:05');

await mf.dispose();
console.log('instagram sync: ok');
