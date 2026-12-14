import { eq } from 'drizzle-orm';
import { getDb } from '../../../../db';
import { appSettings, shoots } from '../../../../db/schema';
import { sessionSecret } from '../../../../lib/auth-mode';
import { shootsFeedCalendar } from '../../../../lib/event-calendar';
import { strongSecret } from '../../../../lib/session';
import { normalizeShootStatus } from '../../../../lib/shoot-status';
import { feedGeneration, feedTokenMatches, SHOOTS_FEED_KEY } from '../../../../lib/shoots-feed';

export const dynamic = 'force-dynamic';

/**
 * All shoots for a personal calendar subscription. The secret address is the only access (calendar apps cannot sign in),
 * so a wrong or outdated token gets the same 404 as a missing page.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };
  const notFound = () => new Response('Календарь не найден', { status: 404, headers });
  const { token } = await params;
  const secret = sessionSecret();
  if (!strongSecret(secret)) return notFound();
  try {
    const db = getDb();
    const [setting] = await db.select().from(appSettings).where(eq(appSettings.key, SHOOTS_FEED_KEY)).limit(1);
    if (!(await feedTokenMatches(secret, feedGeneration(setting?.value), token))) return notFound();
    const rows = await db.select().from(shoots);
    const origin = new URL(request.url).origin;
    const body = shootsFeedCalendar(rows.map(row => ({ ...row, status: normalizeShootStatus(row.status) })), id => `${origin}/events/${id}`);
    return new Response(body, { headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8' } });
  } catch {
    return new Response('Не удалось загрузить календарь. Попробуйте позже.', { status: 503, headers });
  }
}
