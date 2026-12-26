'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, dayLabel } from '../workspace-types';

type Status = { account: string; connected: boolean; keyUntil: string | null; checkedAt: string | null; error: string | null; runAt: string | null; loose: { day: string | null; title: string; permalink: string | null }[] };
const post = (json: Record<string, unknown>) => api<{ more?: boolean }>('/api/integrations', { method: 'POST', json });
const moment = (iso: string) => new Date(iso).toLocaleString('ru', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export default function InstagramSetup() {
  const [s, setS] = useState<Status | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setS((await api<{ instagram: Status }>('/api/integrations')).instagram); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { Promise.resolve().then(load); }, [load]);

  async function work(steps: () => Promise<void>) {
    setError('');
    try { await steps(); } catch (e) { setError((e as Error).message); }
    await load(); setBusy('');
  }
  /** The same portions as the hourly runs, one after another until everything is read. */
  async function readAll() {
    for (const [action, label] of [['instagram.check', 'Читаю ролики…'], ['instagram.figures', 'Читаю статистику…']]) {
      setBusy(label);
      for (let more = true, n = 0; more && n < 40; n++) more = !!(await post({ action })).more;
    }
  }
  const connect = (e: React.FormEvent) => {
    e.preventDefault(); setBusy('Проверяю ключ…');
    void work(async () => { await post({ action: 'instagram.connect', key }); setKey(''); await load(); await readAll(); });
  };
  const disconnect = () => { if (window.confirm('Отключить Instagram? Ключ удалится, ролики и статистика останутся.')) { setBusy('Отключаю…'); void work(async () => { await post({ action: 'instagram.disconnect' }); }); } };

  return <main className="login-page"><section className="login-card">
    <span className="logo" aria-hidden>G</span>
    <h1>Instagram</h1>
    {!s ? <p className="hint">{error || 'Загружаем…'}</p> : <>
      {s.connected
        ? <p className="ok">@{s.account} подключён.{s.checkedAt && ` Проверено ${moment(s.checkedAt)}.`}</p>
        : <p className="hint">Не подключён. После подключения сайт сам каждый час сверяет календарь с @{s.account} и собирает статистику.{s.runAt && ` Последний запуск по расписанию: ${moment(s.runAt)}.`}</p>}
      {s.connected && s.keyUntil && <p className="hint">Ключ действует до {moment(s.keyUntil)}.</p>}
      {s.connected && !busy && s.error && <p role="alert" className="error">{s.error}</p>}
      {(!s.connected || s.error) && <form onSubmit={connect}>
        <label>Ключ Meta<input type="password" autoComplete="off" spellCheck={false} required value={key} onChange={e => setKey(e.target.value)} /></label>
        <button className="primary" disabled={!!busy || !key.trim()}>{s.connected ? 'Заменить ключ' : 'Подключить'}</button>
      </form>}
      {busy && <p role="status" className="hint">{busy}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {s.loose.length > 0 && <div><p className="hint">Вышли, но не относятся ни к одному актёру. Создай карточку и отметь «Выложено» этим днём, ролик привяжется сам.</p>
        <ul>{s.loose.map(m => <li key={m.permalink ?? m.title}>{m.day && dayLabel(m.day)} <a href={m.permalink ?? undefined} target="_blank" rel="noreferrer noopener">{m.title}</a></li>)}</ul></div>}
      {s.connected && <div className="row-actions start"><button disabled={!!busy} onClick={() => work(readAll)}>Проверить сейчас</button><button disabled={!!busy} onClick={disconnect}>Отключить</button></div>}
    </>}
    <Link className="link-button" href="/" prefetch={false}>← На сайт</Link>
  </section></main>;
}
