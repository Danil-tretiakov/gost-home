'use client';
import { useEffect, useState } from 'react';
import { api } from './workspace-types';
import { placeKey, placeName } from '../lib/place-photos';

type Photo = { place: string; image: string; revision: number };

/** Resizes a picked image to at most 1000 px on the long side and returns a JPEG data URL. */
async function toJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('Не удалось открыть картинку')); i.src = url; });
    for (const [side, quality] of [[1000, 0.82], [800, 0.75], [600, 0.7]] as const) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', quality);
      if (data.length <= 650_000) return data;
    }
    throw new Error('Картинка слишком большая');
  } finally { URL.revokeObjectURL(url); }
}

/** Object photos for the places of one reel: shown as thumbnails next to script titles on the actor page. */
export default function PlacePhotosEditor({ places, canEdit }: { places: string[]; canEdit: boolean }) {
  const [photos, setPhotos] = useState<Map<string, Photo> | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api<Photo[]>('/api/place-photos').then(list => { if (alive) setPhotos(new Map(list.map(p => [placeKey(p.place), p]))); }).catch(() => { if (alive) setPhotos(new Map()); });
    return () => { alive = false; };
  }, []);
  const names = [...new Map(places.map(placeName).filter(Boolean).map(p => [placeKey(p), p])).values()];
  if (!names.length || !photos) return null;

  async function save(place: string, image: string) {
    const key = placeKey(place);
    setBusy(key); setError('');
    try {
      const r = await api<Photo>('/api/place-photos', { method: 'POST', json: { place, image, revision: photos!.get(key)?.revision ?? 0 } });
      const next = new Map(photos!); if (r.image) next.set(key, r); else next.delete(key); setPhotos(next);
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить фото'); }
    finally { setBusy(''); }
  }
  async function pick(place: string, file: File | undefined) {
    if (!file) return;
    try { await save(place, await toJpeg(file)); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось открыть картинку'); }
  }
  function link(place: string) {
    const url = window.prompt(`Ссылка на фото «${place}» (https://…)`)?.trim();
    if (url) void save(place, url);
  }

  return <div className="place-photos" aria-label="Фото объектов">
    <span className="hint">Фото объекта — актёр видит его рядом с заголовком сценария по ссылке съёмки</span>
    {names.map(place => {
      const key = placeKey(place); const p = photos.get(key); const working = busy === key;
      return <div className="place-photo" key={key}>
        {p ? <img src={p.image} alt={`Фото: ${place}`} /> : <span className="ph-empty">нет фото</span>}
        <b>{place}</b>
        {canEdit && <>
          <label className="link-button" style={{ margin: 0, cursor: 'pointer' }}>{working ? 'Сохраняем…' : p ? 'Заменить' : 'Загрузить фото'}
            <input type="file" accept="image/*" hidden disabled={working} onChange={e => { void pick(place, e.target.files?.[0]); e.target.value = ''; }} /></label>
          <button type="button" disabled={working} onClick={() => link(place)}>Ссылка</button>
          {p && <button type="button" disabled={working} onClick={() => { if (window.confirm(`Убрать фото «${place}»?`)) void save(place, ''); }}>Убрать</button>}
        </>}
      </div>;
    })}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
