import { getD1 } from '../../../db';
import { forbidden, internalReader } from '../../../lib/actor';
import { addDays, FRESH_DAYS, type AccountDay, type Reel, type Snapshot } from '../../../lib/analytics';
import type { D1 } from '../../../lib/content-writes';
import { headline } from '../../../lib/instagram-match';
import { bangkokDay } from '../../../lib/integrations/instagram-core';

export const dynamic = 'force-dynamic';

type Row = Record<string, string | number | null>;
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const s = (v: unknown) => (typeof v === 'string' ? v : '');
/** Captions can be long: the first line names the video, the end holds the call to action. */
const trim = (c: string) => (c.length > 700 ? c.slice(0, 350) + '\n' + c.slice(-350) : c);

/** Read-only figures for «Аналитика». Team members only; the hourly Instagram sync writes the data, this route never does. */
export async function GET() {
  if (!(await internalReader())) return forbidden();
  let empty: Response | null = null;
  try {
    const db = getD1() as unknown as D1;
    const all = async (text: string, ...args: unknown[]) => ((await (db.prepare(text).bind(...args) as unknown as { all(): Promise<{ results: Row[] }> }).all()).results);
    const today = bangkokDay(new Date().toISOString())!;
    const from = addDays(today, -275); // three 90-day periods and a margin
    const [conn] = await all(`SELECT token_cipher IS NOT NULL AS connected, account_name, last_sync_at, last_error FROM integration_connections WHERE provider = ?`, 'instagram');
    // Never connected: nothing to read, the tables of the statistics may not even exist yet. After a disconnect the history is still shown.
    if (!conn?.connected) empty = Response.json({ today, connected: false, account: null, lastSyncAt: null, lastError: null, reels: [], snapshots: [], days: [] }, { headers: { 'Cache-Control': 'no-store' } });
    if (!conn) return empty!;
    const media = await all(`SELECT m.media_id, m.permalink, m.caption, m.timestamp, m.views, m.reach, m.like_count, m.comments_count, m.shares, m.saves, m.avg_watch_ms, m.skip_rate, c.title, c.primary_member
      FROM instagram_media m LEFT JOIN content_items c ON c.id = m.content_id
      WHERE m.timestamp >= ? AND (m.media_product_type = 'REELS' OR (m.media_product_type IS NULL AND m.media_type = 'VIDEO')) ORDER BY m.timestamp DESC`, from);
    const snaps = await all(`SELECT d.media_id, d.day, d.views FROM instagram_media_daily d JOIN instagram_media m ON m.media_id = d.media_id
      WHERE d.day = date(substr(m.timestamp, 1, 19), '+7 hours', ?)`, `+${FRESH_DAYS} days`);
    const account = await all(`SELECT day, followers, views, reach, reach_followers, reach_non_followers, follows, unfollows FROM instagram_account_daily WHERE day >= ? ORDER BY day`, from);
    const reels: Reel[] = media.flatMap(m => {
      const day = bangkokDay(s(m.timestamp));
      if (!day) return [];
      const caption = s(m.caption);
      const utc = Number(s(m.timestamp).slice(11, 13));
      return [{ id: s(m.media_id), permalink: s(m.permalink) || null, title: headline(caption) || s(m.title) || 'Ролик без подписи', caption: trim(caption), day, hour: (utc + 7) % 24,
        member: s(m.primary_member) || null, views: n(m.views), reach: n(m.reach), likes: n(m.like_count), comments: n(m.comments_count), shares: n(m.shares), saves: n(m.saves), avgWatchMs: n(m.avg_watch_ms), skipRate: n(m.skip_rate) }];
    });
    return Response.json({
      today, connected: !!conn?.connected, account: s(conn?.account_name) || null, lastSyncAt: s(conn?.last_sync_at) || null, lastError: s(conn?.last_error) || null,
      reels, snapshots: snaps.map(x => ({ id: s(x.media_id), day: s(x.day), views: n(x.views) })) satisfies Snapshot[],
      days: account.map(d => ({ day: s(d.day), followers: n(d.followers), views: n(d.views), reach: n(d.reach), reachFollowers: n(d.reach_followers), reachNonFollowers: n(d.reach_non_followers), follows: n(d.follows), unfollows: n(d.unfollows) })) satisfies AccountDay[],
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return empty ?? Response.json({ error: 'Не удалось загрузить аналитику' }, { status: 503 });
  }
}
