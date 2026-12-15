/**
 * Location photos: one picture per object/location name (the «Объекты и локации» value of a Reels item).
 * Stored in app_settings[place_photos] as { [normalized name]: { key, mime, name, at } }; the image itself lives in R2 under place/.
 * Pure helpers only (no runtime imports), so scripts can test them.
 */
export const PLACE_PHOTOS_KEY = 'place_photos';
export type PlacePhoto = { key: string; mime: string; name: string; at: string };
export type PlacePhotos = Record<string, PlacePhoto>;

export const normPlace = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');

export function parsePlacePhotos(raw: unknown): PlacePhotos {
  let v: unknown = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return {}; } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: PlacePhotos = {};
  for (const [k, p] of Object.entries(v as Record<string, unknown>)) {
    const x = p as Partial<PlacePhoto> | null;
    if (x && typeof x.key === 'string' && /^place\/[0-9a-f-]{36}$/.test(x.key) && typeof x.mime === 'string') out[k] = { key: x.key, mime: x.mime, name: String(x.name ?? k), at: String(x.at ?? '') };
  }
  return out;
}

/** Public URL of a place photo; the version query busts caches after a replacement. */
export const placePhotoUrl = (place: string, p: PlacePhoto) => `/api/place-photos?place=${encodeURIComponent(normPlace(place))}&v=${encodeURIComponent(p.key.slice(-8))}`;

/** First place of the item that has a photo. */
export function photoForPlaces(places: string[], photos: PlacePhotos): { place: string; photo: PlacePhoto } | null {
  for (const place of places) { const p = photos[normPlace(place)]; if (p) return { place, photo: p }; }
  return null;
}
