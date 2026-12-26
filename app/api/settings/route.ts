import { eq, inArray } from 'drizzle-orm';
import { getD1, getDb } from '../../../db';
import { appSettings, integrationConnections } from '../../../db/schema';
import { applySettingsSave } from '../../../lib/content-writes';
import { currentEditor, forbidden, internalReader, sameOrigin } from '../../../lib/actor';
import { INSTAGRAM_STATE_KEY, parseInstagramState } from '../../../lib/instagram-days';
import { DAY_SLOTS_KEY, mergePlan, parsePlanSettings, PLAN_SETTINGS_KEY } from '../../../lib/plan-settings';
import { heldDays, parseDaySlots } from '../../../lib/publish-plan';
import { bangkokToday, resyncQuietly } from '../../../lib/resync';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const rows = await getDb().select().from(appSettings).where(inArray(appSettings.key, [PLAN_SETTINGS_KEY, DAY_SLOTS_KEY, INSTAGRAM_STATE_KEY]));
    // For the team: when the calendar was last compared with Instagram.
    const [conn] = await internalReader() ? await getDb().select({ key: integrationConnections.tokenCipher, checkedAt: integrationConnections.lastSyncAt, error: integrationConnections.lastError }).from(integrationConnections).where(eq(integrationConnections.provider, 'instagram')).limit(1) : [];
    const instagram = conn?.key ? { checkedAt: conn.checkedAt, error: conn.error } : null;
    const row = rows.find(r => r.key === PLAN_SETTINGS_KEY);
    // Days that ended since the last re-plan are included, so the first load after a break already shows them.
    const held = heldDays(parseDaySlots(rows.find(r => r.key === DAY_SLOTS_KEY)?.value), [], bangkokToday(), parseInstagramState(rows.find(r => r.key === INSTAGRAM_STATE_KEY)?.value).empty);
    let stored: unknown = null;
    try { stored = row ? JSON.parse(row.value) : null; } catch { stored = null; }
    return Response.json({ plan: { ...mergePlan(stored), heldDays: held }, revision: row?.revision ?? 0, isDefault: !row, instagram }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Не удалось загрузить настройки' }, { status: 503 });
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden(req);
  const actor = await currentEditor();
  if (!actor) return forbidden(req);
  let x: Record<string, unknown>;
  try { x = await req.json(); } catch { return Response.json({ error: 'Неверный запрос' }, { status: 400 }); }
  const plan = parsePlanSettings(x.plan);
  if (!plan || !Number.isInteger(x.revision)) return Response.json({ error: 'Проверьте значения плана' }, { status: 400 });
  const revision = x.revision as number;
  try {
    const db = getDb();
    const value = JSON.stringify(plan);
    const [before] = await db.select().from(appSettings).where(eq(appSettings.key, PLAN_SETTINGS_KEY)).limit(1);
    const applied = await applySettingsSave(getD1(), { key: PLAN_SETTINGS_KEY, value, revision, actor, before: before?.value ?? null });
    if (!applied) return Response.json({ error: 'Настройки уже изменены. Обновите страницу.' }, { status: 409 });
    await resyncQuietly(actor); // new monthly targets change the rotation
    return Response.json({ plan, revision: revision + 1, isDefault: false });
  } catch {
    return Response.json({ error: 'Не удалось сохранить настройки' }, { status: 503 });
  }
}
