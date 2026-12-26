import { eq, inArray } from 'drizzle-orm';
import { getD1, getDb } from '../db';
import { appSettings, contentItems } from '../db/schema';
import { applyStatusChange, q, type D1 } from './content-writes';
import { INSTAGRAM_STATE_KEY, parseInstagramState } from './instagram-days';
import { DAY_SLOTS_KEY, mergePlan, PLAN_SETTINGS_KEY } from './plan-settings';
import { hasPastDates, heldDays, overdueToPublish, parseDaySlots, publishPlan, resyncChanges, type DaySlots } from './publish-plan';

export const bangkokToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());

/** Who is shown in the history for what the site does by itself. */
export const AUTO_ACTOR = 'Автоматически';
const AUTO_PUBLISH_COMMENT = 'Дата публикации прошла';

type Row = typeof contentItems.$inferSelect;

/**
 * Marks Reels whose publish day is over without «Выложено» as published on that day (lib/publish-plan.ts → overdueToPublish).
 * Each one is an ordinary revision-guarded status change with history and audit, so an item edited in between is left alone.
 */
async function publishOverdue(due: Row[]) {
  const done: { id: string; date: string }[] = [];
  for (const i of due) {
    const applied = await applyStatusChange(getD1(), {
      id: i.id, revision: i.revision, from: i.productionStatus, to: 'published', publishedAt: i.plannedPublishDate, comment: AUTO_PUBLISH_COMMENT,
      actor: AUTO_ACTOR, previousPublishedAt: i.publishedAt, versionId: null,
    });
    if (applied) done.push({ id: i.id, date: i.plannedPublishDate! });
  }
  return done;
}

/**
 * Recomputes the publish day of every Reels item still to be published (lib/publish-plan.ts) and stores the
 * differences in one D1 batch. Each update is revision-guarded: an item edited in between is simply left for the next run.
 * Facts first: Reels whose day went by without «Выложено» are marked published before the plan is computed.
 */
export async function resyncPublishDates(actor: string, today = bangkokToday()) {
  const db = getDb();
  const [loaded, settings] = await Promise.all([db.select().from(contentItems), db.select().from(appSettings).where(inArray(appSettings.key, [PLAN_SETTINGS_KEY, DAY_SLOTS_KEY, INSTAGRAM_STATE_KEY]))]);
  const setting = settings.find(s => s.key === PLAN_SETTINGS_KEY), slotsRow = settings.find(s => s.key === DAY_SLOTS_KEY);
  let stored: unknown = null; try { stored = setting ? JSON.parse(setting.value) : null; } catch { stored = null; }
  const due = overdueToPublish(loaded, today);
  const published = await publishOverdue(due);
  // Plan on what is stored now: also when another request marked the same item a moment earlier.
  const rows = due.length ? await db.select().from(contentItems) : loaded;
  // Days that ended with only a name on them stay with that actor, so the end of a day never re-dates anybody.
  const held = heldDays(parseDaySlots(slotsRow?.value), rows, today, parseInstagramState(settings.find(s => s.key === INSTAGRAM_STATE_KEY)?.value).empty);
  const plan = { ...mergePlan(stored), heldDays: held };
  const changes = resyncChanges(rows, today, plan);
  const dates = new Map(changes.map(c => [c.id, c.date]));
  const next: DaySlots = { asOf: today, held, days: Object.fromEntries(publishPlan(rows.map(r => dates.has(r.id) ? { ...r, plannedPublishDate: dates.get(r.id)! } : r), today, plan).map(s => [s.date, s.member])) };
  const slots = JSON.stringify(next);
  if (!changes.length && slots === slotsRow?.value) return { published, changed: changes };
  const d1 = getD1() as unknown as D1;
  const sql = q(d1);
  const now = new Date().toISOString();
  const saveSlots = sql`INSERT INTO app_settings (key, value, updated_at, updated_by, revision) VALUES (${DAY_SLOTS_KEY}, ${slots}, ${now}, ${actor}, 1)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by, revision = revision + 1`;
  await d1.batch(!changes.length ? [saveSlots] : [
    saveSlots,
    ...changes.map(c => sql`UPDATE content_items SET planned_publish_date = ${c.date}, updated_at = ${now}, updated_by = ${actor}, revision = revision + 1
      WHERE id = ${c.id} AND revision = ${c.revision} AND type = 'reel' AND production_status NOT IN ('published', 'cancelled')`),
    sql`INSERT INTO audit_events (id, entity, entity_id, action, actor, at, before, after)
      VALUES (${crypto.randomUUID()}, 'schedule', ${today}, 'resync', ${actor}, ${now}, NULL, ${JSON.stringify(changes)})`,
  ]);
  return { published, changed: changes };
}

/** Best-effort resync after a write: the write itself has already succeeded, so a failure here is not an error for the user. */
export async function resyncQuietly(actor: string) {
  try { await resyncPublishDates(actor); } catch { /* next change or the resync endpoint will catch up */ }
}

/**
 * On every load of the content list: if a new day has begun, a publish day went by without «Выложено» or any day is stale, mark and re-plan
 * before anyone sees a shifted schedule. Usually nothing to do. Returns the rows to show: re-read after a catch-up, or the
 * given ones when the database is busy (the next load, at most 30 s later in an open tab, tries again).
 */
export async function catchUpSchedule(rows: Row[], today = bangkokToday()): Promise<Row[]> {
  try {
    const [slots] = await getDb().select().from(appSettings).where(eq(appSettings.key, DAY_SLOTS_KEY)).limit(1);
    if (parseDaySlots(slots?.value)?.asOf === today && !hasPastDates(rows, today)) return rows;
    await resyncPublishDates(AUTO_ACTOR, today);
    return await getDb().select().from(contentItems);
  } catch { return rows; }
}
