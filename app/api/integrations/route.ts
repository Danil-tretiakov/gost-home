import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { getDb } from '../../../db';
import { instagramMedia, integrationConnections } from '../../../db/schema';
import { actorWith, forbidden, sameOrigin } from '../../../lib/actor';
import { ACCOUNT, bangkokDay, InstagramError, isReel } from '../../../lib/integrations/instagram-core';
import { higgsfieldConfigured } from '../../../lib/integrations/higgsfield';
import { secret } from '../../../lib/integrations/env';
import { bucket } from '../../../lib/files';
import { headline } from '../../../lib/instagram-match';
import { checkPosts, collectFigures, connectInstagram, disconnectInstagram, lastRun, START } from '../../../lib/instagram-sync';

export const dynamic = 'force-dynamic';
const bad = (error: string, status = 400) => Response.json({ error }, { status });

/** Connection status for admins. Keys are never returned, only whether they exist. */
export async function GET() {
  if (!(await actorWith('admin'))) return forbidden();
  try {
    const db = getDb();
    const [conn] = await db.select().from(integrationConnections).where(eq(integrationConnections.provider, 'instagram')).limit(1);
    const connected = !!conn?.tokenCipher;
    // Videos that belong to no day of any actor: a person decides, the site does not guess.
    const loose = connected ? (await db.select({ caption: instagramMedia.caption, permalink: instagramMedia.permalink, timestamp: instagramMedia.timestamp, mediaType: instagramMedia.mediaType, mediaProductType: instagramMedia.mediaProductType })
      .from(instagramMedia).where(and(isNull(instagramMedia.contentId), eq(instagramMedia.ignored, 0), gte(instagramMedia.timestamp, START))).orderBy(desc(instagramMedia.timestamp)).limit(20))
      .filter(isReel).map(m => ({ day: bangkokDay(m.timestamp), title: headline(m.caption) ?? 'Ролик без подписи', permalink: m.permalink })) : [];
    return Response.json({
      higgsfield: { configured: higgsfieldConfigured() }, storage: { connected: !!bucket(), linkSigning: !!secret('FILE_LINK_SECRET') },
      instagram: { account: ACCOUNT, connected, keyUntil: connected ? conn.tokenExpiresAt : null, checkedAt: conn?.lastSyncAt ?? null, error: connected ? conn.lastError : null, runAt: await lastRun(), loose },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return bad('Не удалось загрузить интеграции', 503); }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden(req);
  const actor = await actorWith('admin');
  if (!actor) return forbidden(req);
  let x: Record<string, unknown>;
  try { x = await req.json(); } catch { return bad('Неверный запрос'); }
  try {
    switch (x.action) {
      case 'instagram.connect': {
        const key = typeof x.key === 'string' ? x.key.trim() : '';
        if (!/^[\w|-]{40,600}$/.test(key)) return bad('Это не похоже на ключ Meta. Скопируй его целиком, он начинается с EAA.');
        await connectInstagram(key, actor);
        return Response.json({ ok: true });
      }
      // Same work as the hourly run, in the same small portions: the page asks again while there is `more`.
      case 'instagram.check': case 'instagram.figures': {
        const r = await (x.action === 'instagram.check' ? checkPosts() : collectFigures());
        return !r.connected ? bad('Instagram не подключён', 409) : r.error ? bad(r.error, 502) : Response.json({ more: r.more });
      }
      case 'instagram.disconnect': await disconnectInstagram(actor); return Response.json({ ok: true });
      default: return bad('Неизвестное действие');
    }
  } catch (e) {
    return e instanceof InstagramError ? bad(e.message, 502) : bad('Не удалось сохранить. Ничего не изменено.', 503);
  }
}
