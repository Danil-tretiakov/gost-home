import { eq } from 'drizzle-orm';
import { getD1, getDb } from '../../../db';
import { appSettings } from '../../../db/schema';
import { currentEditor, forbidden, sameOrigin } from '../../../lib/actor';
import { sessionSecret } from '../../../lib/auth-mode';
import { applySettingsSave } from '../../../lib/content-writes';
import { strongSecret } from '../../../lib/session';
import { feedGeneration, feedLinks, feedToken, SHOOTS_FEED_KEY } from '../../../lib/shoots-feed';

export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store' };
const unavailable = () => Response.json({ error: 'Подписка на этом сервере пока недоступна.' }, { status: 503 });

async function stored() {
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, SHOOTS_FEED_KEY)).limit(1);
  return row ?? null;
}

/** Subscription links for the editor's own calendar. Editors only: the feed shows every shoot with notes and projects. */
export async function GET(req: Request) {
  if (!(await currentEditor())) return forbidden();
  const secret = sessionSecret();
  if (!strongSecret(secret)) return unavailable();
  try {
    const token = await feedToken(secret, feedGeneration((await stored())?.value));
    return Response.json({ links: feedLinks(new URL(req.url).origin, token) }, { headers: noStore });
  } catch {
    return Response.json({ error: 'Не удалось получить ссылку. Повторите попытку.' }, { status: 503 });
  }
}

/** «Сменить ссылку»: the next generation of the token. The previous address stops working at once. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden(req);
  const actor = await currentEditor();
  if (!actor) return forbidden(req);
  let x: { action?: unknown } | null;
  try { x = await req.json(); } catch { return Response.json({ error: 'Неверный запрос' }, { status: 400 }); }
  if (x?.action !== 'reset') return Response.json({ error: 'Неверный запрос' }, { status: 400 });
  const secret = sessionSecret();
  if (!strongSecret(secret)) return unavailable();
  try {
    const row = await stored();
    const generation = feedGeneration(row?.value) + 1;
    const applied = await applySettingsSave(getD1(), { key: SHOOTS_FEED_KEY, value: JSON.stringify({ generation }), revision: row?.revision ?? 0, actor, before: row?.value ?? null });
    if (!applied) return Response.json({ error: 'Ссылку только что сменили. Закройте окно и откройте снова.' }, { status: 409 });
    return Response.json({ links: feedLinks(new URL(req.url).origin, await feedToken(secret, generation)) }, { headers: noStore });
  } catch {
    return Response.json({ error: 'Не удалось сменить ссылку. Повторите попытку.' }, { status: 503 });
  }
}
