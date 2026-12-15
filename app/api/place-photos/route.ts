import { eq } from 'drizzle-orm';
import { getD1, getDb } from '../../../db';
import { appSettings } from '../../../db/schema';
import { currentEditor, forbidden, sameOrigin } from '../../../lib/actor';
import { applySettingsSave } from '../../../lib/content-writes';
import { checkFile } from '../../../lib/files-core';
import { bucket } from '../../../lib/files';
import { normPlace, parsePlacePhotos, placePhotoUrl, PLACE_PHOTOS_KEY } from '../../../lib/place-photos';

export const dynamic = 'force-dynamic';
const bad = (error: string, status = 400) => Response.json({ error }, { status });
const MAX_PHOTO = 10 * 1024 * 1024;

async function load() {
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, PLACE_PHOTOS_KEY)).limit(1);
  return { photos: parsePlacePhotos(row?.value ?? null), revision: row?.revision ?? 0, before: row?.value ?? null };
}

/**
 * ?place=… streams that location's photo. It is public on purpose: actors open the shoot link without an account,
 * and only pictures registered as location photos are served (never other storage objects).
 * Without ?place it lists photos (team editors only).
 */
export async function GET(req: Request) {
  const place = new URL(req.url).searchParams.get('place');
  try {
    const { photos } = await load();
    if (place === null) {
      if (!(await currentEditor())) return forbidden(req);
      return Response.json({ photos: Object.fromEntries(Object.entries(photos).map(([k, p]) => [k, { name: p.name, url: placePhotoUrl(k, p) }])) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const p = photos[normPlace(place)];
    const b = bucket();
    if (!p || !b) return bad('Фото не найдено', 404);
    const obj = await b.get(p.key);
    if (!obj) return bad('Фото не найдено', 404);
    return new Response(obj.body, { headers: { 'Content-Type': p.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
  } catch { return bad('Не удалось открыть фото', 503); }
}

/** Upload (multipart: place, file). Replaces the previous photo of that location. Editors only. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden(req);
  const actor = await currentEditor();
  if (!actor) return forbidden(req);
  const b = bucket();
  if (!b) return bad('Хранилище не подключено', 503);
  if (Number(req.headers.get('content-length') ?? 0) > MAX_PHOTO + 64 * 1024) return bad('Фото больше 10 МБ', 413);
  let form: FormData;
  try { form = await req.formData(); } catch { return bad('Неверный запрос'); }
  const file = form.get('file'); const placeIn = form.get('place');
  const place = typeof placeIn === 'string' ? placeIn.trim().slice(0, 200) : '';
  if (!(file instanceof File) || !place) return bad('Выберите фото');
  if (file.size > MAX_PHOTO) return bad('Фото больше 10 МБ', 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkFile(bytes.subarray(0, 32), bytes.byteLength, file.type);
  if (!check.ok) return bad(check.error, 415);
  if (check.kind !== 'image') return bad('Нужна картинка: JPEG, PNG или WebP', 415);
  const key = `place/${crypto.randomUUID()}`;
  try {
    await b.put(key, bytes, { httpMetadata: { contentType: check.mime }, customMetadata: { place } });
    for (let attempt = 0; attempt < 3; attempt++) {
      const { photos, revision, before } = await load();
      const k = normPlace(place);
      const next = { ...photos, [k]: { key, mime: check.mime, name: place, at: new Date().toISOString() } };
      if (await applySettingsSave(getD1(), { key: PLACE_PHOTOS_KEY, value: JSON.stringify(next), revision, actor, before })) {
        // The replaced picture stays in storage (nothing user-made is deleted); only the reference changes.
        return Response.json({ place: k, url: placePhotoUrl(k, next[k]) }, { status: 201 });
      }
    }
    return bad('Фото уже меняли. Попробуйте ещё раз.', 409);
  } catch { return bad('Не удалось сохранить фото', 503); }
}
