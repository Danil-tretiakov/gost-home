'use client';
import { useEffect, useRef, useState } from 'react';

type Listed = Record<string, { name: string; url: string }>;
const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');

/** Location photos for the item's objects: actors see them as thumbnails next to the script on the shoot link. */
export default function PlacePhotos({ places }: { places: string[] }) {
  const [photos, setPhotos] = useState<Listed | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const target = useRef('');
  useEffect(() => {
    let off = false;
    fetch('/api/place-photos', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => { if (!off) setPhotos((j as { photos?: Listed } | null)?.photos ?? {}); }).catch(() => { if (!off) setPhotos({}); });
    return () => { off = true; };
  }, []);
  const list = [...new Set(places.map(p => p.trim()).filter(Boolean))];
  if (!list.length || photos === null) return null;
  async function upload(file: File) {
    const place = target.current;
    setBusy(place); setMsg('');
    try {
      const fd = new FormData(); fd.set('place', place); fd.set('file', file);
      const r = await fetch('/api/place-photos', { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({})) as { error?: string; place?: string; url?: string };
      if (!r.ok) { setMsg(j.error ?? 'Не удалось загрузить фото'); return; }
      setPhotos(p => ({ ...(p ?? {}), [j.place ?? norm(place)]: { name: place, url: j.url ?? '' } }));
    } catch { setMsg('Нет связи. Попробуйте ещё раз.'); }
    finally { setBusy(''); if (input.current) input.current.value = ''; }
  }
  return <div className="place-photos">
    <span className="place-photos-label">Фото локаций · актёр видит его рядом со сценарием по ссылке на съёмку</span>
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
    <div className="place-photos-row">{list.map(place => { const ph = photos[norm(place)]; return <div key={place} className="place-photo">
      {ph ? <a href={ph.url} target="_blank" rel="noopener"><img src={ph.url} alt={place} width={64} height={64} /></a> : <span className="place-photo-empty">нет фото</span>}
      <span className="place-photo-name">{place}</span>
      <button type="button" disabled={!!busy} onClick={() => { target.current = place; input.current?.click(); }}>{busy === place ? 'Загружаем…' : ph ? 'Заменить' : 'Загрузить фото'}</button>
    </div>; })}</div>
    {msg && <p role="alert" className="error">{msg}</p>}
  </div>;
}
