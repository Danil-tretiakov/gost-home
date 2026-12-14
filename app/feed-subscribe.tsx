'use client';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarSync } from 'lucide-react';
import { api } from './workspace-types';

type Links = { https: string; webcal: string; google: string };

/** One-time subscription of the editor's own calendar to every shoot. The calendar app then keeps it up to date by itself. */
export default function FeedSubscribe() {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<Links | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);

  async function show() {
    setOpen(true); setMessage(''); setError(''); setManual(false);
    if (links) return;
    try { setLinks((await api<{ links: Links }>('/api/calendar-feed')).links); }
    catch (e) { setError((e as Error).message); }
  }
  async function copy() {
    if (!links) return;
    try { await navigator.clipboard.writeText(links.https); setMessage('Ссылка скопирована.'); setManual(false); }
    catch { setMessage(''); setManual(true); }
  }
  async function reset() {
    if (busy || !window.confirm('Старая ссылка перестанет работать, и календарь, подключённый по ней, больше не будет обновляться. Сменить ссылку?')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      setLinks((await api<{ links: Links }>('/api/calendar-feed', { method: 'POST', json: { action: 'reset' } })).links);
      setMessage('Ссылка сменена. Подключите календарь заново, а старый удалите.');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" className="feed-open" onClick={show}><CalendarSync size={15} aria-hidden /> В мой календарь</button>
    {open && createPortal(<div className="overlay" onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
      <section className="modal feed-modal" role="dialog" aria-modal="true" aria-labelledby="feed-title">
        <div className="modal-head"><div><div className="eyebrow">GOST HOME / КАЛЕНДАРЬ</div><h2 id="feed-title">Все съёмки в вашем календаре</h2></div>
          <button type="button" aria-label="Закрыть" onClick={() => setOpen(false)}>✕</button></div>
        <p className="feed-lead">Подключите один раз. Дальше новые съёмки, переносы и отмены будут появляться в календаре сами, с датой и временем начала и конца.</p>
        {error ? <p role="alert" className="error">{error}</p> : !links ? <p className="feed-status">Готовим ссылку…</p> : <>
          <div className="feed-actions">
            <a className="button primary" href={links.google} target="_blank" rel="noopener noreferrer">Google Календарь</a>
            <a className="button" href={links.webcal}>iPhone и Mac</a>
            <button type="button" onClick={copy}>Скопировать ссылку</button>
          </div>
          {manual && <label className="feed-manual">Ссылка календаря<input readOnly value={links.https} onFocus={e => e.currentTarget.select()} /></label>}
          <ul className="feed-notes">
            <li>Google: откройте на компьютере и нажмите «Добавить». Google обновляет такие календари сам, иногда с задержкой в несколько часов.</li>
            <li>iPhone и Mac: откроется Календарь, нажмите «Подписаться».</li>
            <li>Ссылка личная: по ней видны все съёмки с заметками. Участникам отправляйте ссылку из карточки съёмки.</li>
          </ul>
          <button type="button" className="link-button" disabled={busy} onClick={reset}>{busy ? 'Меняем…' : 'Сменить ссылку'}</button>
        </>}
        <p role="status" aria-live="polite" className="feed-status">{message}</p>
      </section>
    </div>, document.body)}
  </>;
}
