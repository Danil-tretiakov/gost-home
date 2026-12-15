/**
 * Photo of an object/location (one per place name), shown as a thumbnail next to script titles on the
 * actor page and in the reel card. Stored in app_settings under `place_photo:<name>` — no new table,
 * no migration. Value: JSON { place, image } where image is a small JPEG data URL or an https link.
 */
export const PLACE_PHOTO_PREFIX = 'place_photo:';
/** ~500 KB of base64: the editor resizes uploads to ~1000 px, which is far below this. */
export const MAX_IMAGE_CHARS = 700_000;

export const placeName = (place: string) => place.trim().replace(/\s+/g, ' ');
export const placeKey = (place: string) => PLACE_PHOTO_PREFIX + placeName(place).toLocaleLowerCase('ru');

export function isPlaceImage(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (v.startsWith('data:')) return v.length <= MAX_IMAGE_CHARS && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v);
  return v.length <= 2000 && /^https:\/\/[^\s"'<>]+$/.test(v);
}

export function readPlacePhoto(value: string): { place: string; image: string } | null {
  try {
    const x = JSON.parse(value) as { place?: unknown; image?: unknown };
    return typeof x.place === 'string' && isPlaceImage(x.image) ? { place: x.place, image: x.image } : null;
  } catch { return null; }
}
