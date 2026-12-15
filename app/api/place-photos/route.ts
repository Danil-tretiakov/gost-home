import { like } from 'drizzle-orm';
import { getD1, getDb } from '../../../db';
import { appSettings } from '../../../db/schema';
import { q, type D1 } from '../../../lib/content-writes';
import { currentEditor, forbidden, internalReader, sameOrigin } from '../../../lib/actor';
import { isPlaceImage, PLACE_PHOTO_PREFIX, placeKey, placeName, readPlacePhoto } from '../../../lib/place-photos';

export const dynamic = 'force-dynamic';

/** All object photos: [{ place, image, revision }]. Team members only (the actor page reads the database itself). */
export async function GET() {
  if (!(await internalReader())) return forbidden();
  try {
    const rows = await getDb().select().from(appSettings).where(like(appSettings.key, PLACE_PHOTO_PREFIX + '%'));
    const photos = rows.flatMap(r => { const p = readPlacePhoto(r.value); return p ? [{ ...p, revision: r.revision }] : []; });
    return Response.json(photos, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Не удалось загрузить фото объектов' }, { status: 503 });
  }
}

/** Set ({ place, image, revision }) or remove ({ place, image: '', revision }) the photo of one object. revision 0 = new. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden(req);
  const actor = await currentEditor();
  if (!actor) return forbidden(req);
  let x: Record<string, unknown>;
  try { x = await req.json(); } catch { return Response.json({ error: 'Неверный запрос' }, { status: 400 }); }
  const place = typeof x.place === 'string' ? placeName(x.place) : '';
  const remove = x.image === '';
  if (!place || place.length > 200 || !Number.isInteger(x.revision) || (!remove && !isPlaceImage(x.image))) {
    return Response.json({ error: 'Нужна картинка JPEG/PNG/WebP до 500 КБ или ссылка https://' }, { status: 400 });
  }
  const key = placeKey(place);
  const revision = x.revision as number;
  const now = new Date().toISOString();
  const value = remove ? '' : JSON.stringify({ place, image: x.image });
  const db = getD1() as unknown as D1;
  const sql = q(db);
  // The audit row records the change, not the picture itself.
  const note = JSON.stringify({ place, photo: remove ? null : String(x.image).startsWith('data:') ? `upload ${String(x.image).length} chars` : x.image });
  const write = remove
    ? sql`DELETE FROM app_settings WHERE key = ${key} AND revision = ${revision}`
    : revision === 0
      ? sql`INSERT INTO app_settings (key, value, updated_at, updated_by, revision) VALUES (${key}, ${value}, ${now}, ${actor}, 1) ON CONFLICT(key) DO NOTHING`
      : sql`UPDATE app_settings SET value = ${value}, updated_at = ${now}, updated_by = ${actor}, revision = revision + 1 WHERE key = ${key} AND revision = ${revision}`;
  try {
    const results = await db.batch([
      write,
      sql`INSERT INTO audit_events (id, entity, entity_id, action, actor, at, before, after)
        SELECT ${crypto.randomUUID()}, 'settings', ${key}, ${remove ? 'delete' : 'update'}, ${actor}, ${now}, NULL, ${note} WHERE changes() = 1`,
    ]);
    const changes = (results[0] as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0;
    if (changes !== 1) return Response.json({ error: 'Фото уже изменили. Обновите страницу.' }, { status: 409 });
    return Response.json(remove ? { place, image: '', revision: 0 } : { place, image: x.image, revision: revision + 1 });
  } catch {
    return Response.json({ error: 'Не удалось сохранить фото' }, { status: 503 });
  }
}
