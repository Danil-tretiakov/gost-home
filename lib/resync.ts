import { eq } from 'drizzle-orm';
import { getD1, getDb } from '../db';
import { appSettings, contentItems } from '../db/schema';
import { q, type D1 } from './content-writes';
import { mergePlan, PLAN_SETTINGS_KEY } from './plan-settings';
import { resyncChanges } from './publish-plan';

const bangkokToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());

/**
 * Recomputes the publish day of every Reels item still to be published (lib/publish-plan.ts) and stores the
 * differences in one D1 batch. Each update is revision-guarded: an item edited in between is simply left for the next run.
 */
export async function resyncPublishDates(actor: string, today = bangkokToday()) {
  const db = getDb();
  const [rows, [setting]] = await Promise.all([db.select().from(contentItems), db.select().from(appSettings).where(eq(appSettings.key, PLAN_SETTINGS_KEY)).limit(1)]);
  let stored: unknown = null; try { stored = setting ? JSON.parse(setting.value) : null; } catch { stored = null; }
  const changes = resyncChanges(rows, today, mergePlan(stored));
  if (!changes.length) return [];
  const d1 = getD1() as unknown as D1;
  const sql = q(d1);
  const now = new Date().toISOString();
  await d1.batch([
    ...changes.map(c => sql`UPDATE content_items SET planned_publish_date = ${c.date}, updated_at = ${now}, updated_by = ${actor}, revision = revision + 1
      WHERE id = ${c.id} AND revision = ${c.revision} AND type = 'reel' AND production_status NOT IN ('published', 'cancelled')`),
    sql`INSERT INTO audit_events (id, entity, entity_id, action, actor, at, before, after)
      VALUES (${crypto.randomUUID()}, 'schedule', ${today}, 'resync', ${actor}, ${now}, NULL, ${JSON.stringify(changes)})`,
  ]);
  return changes;
}

/** Best-effort resync after a write: the write itself has already succeeded, so a failure here is not an error for the user. */
export async function resyncQuietly(actor: string) {
  try { await resyncPublishDates(actor); } catch { /* next change or the resync endpoint will catch up */ }
}
