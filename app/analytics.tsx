'use client';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus, Plus, Wrench } from 'lucide-react';
import { analyze, change, median, num, pct, PERIODS, type AccountDay, type Advice, type Analysis, type Finding, type Group, type Kpi, type Period, type Reel, type Snapshot } from '../lib/analytics';
import { SHOOT_TEAM } from '../lib/shoot-team';
import { api } from './workspace-types';
import './analytics.css';

type Data = { today: string; connected: boolean; account: string | null; lastSyncAt: string | null; lastError: string | null; reels: Reel[]; snapshots: Snapshot[]; days: AccountDay[] };
const color = (name: string) => SHOOT_TEAM.find(t => t[0] === name)?.[2] ?? '#889';
const short = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('ru', { day: 'numeric', month: 'short' }).replace('.', '');
const show = (v: number | null) => (v === null ? '—' : num(v));

/** «Аналитика»: Instagram figures, before and after, findings and what to do. All computed by lib/analytics.ts, without AI. */
export function Analytics() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<Period>(30);
  useEffect(() => { let live = true; api<Data>('/api/analytics').then(d => { if (live) setData(d); }, e => { if (live) setError((e as Error).message); }); return () => { live = false; }; }, []);
  const a = useMemo(() => (data ? analyze({ reels: data.reels, snapshots: data.snapshots, account: data.days, today: data.today, period }) : null), [data, period]);
  if (error) return <div role="alert" className="error">{error}</div>;
  if (!data || !a) return <div className="skeleton" aria-busy="true">Загружаем…</div>;
  if (!data.reels.length) return <Empty data={data} />;
  const synced = data.lastSyncAt ? new Date(data.lastSyncAt).toLocaleString('ru', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
  return <div className="an">
    <div className="an-bar">
      <div className="who-chips" role="group" aria-label="Период">{PERIODS.map(p => <button type="button" key={p} aria-pressed={p === period} className={'who-chip ' + (p === period ? 'on' : '')} onClick={() => setPeriod(p)}>{p} дней</button>)}</div>
      <span className="hint">{short(a.start)} – {short(a.today)} против {short(a.prevStart)} – {short(prevEnd(a))}{synced && ` · обновлено ${synced}`}</span>
    </div>
    {(data.lastError || !data.connected) && <div role="alert" className="error">Instagram сейчас не обновляется, показаны последние полученные цифры.</div>}
    <section className={'an-verdict ' + a.verdict.tone}><h2>{a.verdict.title}</h2><p>{a.verdict.text}</p></section>
    <div className="an-kpis">{a.kpis.map(k => <Tile key={k.key} k={k} />)}</div>
    {(a.findings.length > 0 || a.advice.length > 0) && <div className="an-cols">
      <Notes title="Что видно" items={a.findings} />
      <div><Todo title="Что исправить" kind="fix" items={a.advice} empty={a.verdict.tone === 'bad' ? 'Просмотры упали, но где именно слабое место, по этим цифрам не видно.' : undefined} /><Todo title="Что добавить" kind="add" items={a.advice} /></div>
    </div>}
    <Chart a={a} />
    <div className="an-cols"><Groups title="По актёрам" rows={a.members} dots /><Groups title="По темам" rows={a.themes} /></div>
    <Reels a={a} />
    <p className="hint">Обычный ролик считается по медиане: половина роликов набрала больше, половина меньше. Ролики младше 3 дней ещё набирают и в сравнение не входят{a.fresh ? ` (сейчас ${a.fresh})` : ''}. Прочерк значит, что Instagram не дал цифру.</p>
  </div>;
}
/** Before the first figures: says what is missing, never shows zeros or sample numbers. */
function Empty({ data }: { data: Data }) {
  const [title, text] = !data.connected ? ['Instagram ещё не подключён', 'Цифр пока нет. После подключения здесь появятся просмотры, охват и комментарии: было и стало, лучшие и слабые ролики, что исправить и что добавить.']
    : data.lastError ? ['Instagram подключён, но цифры не пришли', `Ответ Instagram: ${data.lastError}`]
    : ['Instagram подключён, цифры загружаются', 'Сайт собирает ролики сам, обычно в течение часа.'];
  return <section className="an-verdict"><h2>{title}</h2><p>{text}</p>{!data.connected && <p><a href="/instagram">Подключить</a></p>}</section>;
}
const prevEnd = (a: Analysis) => new Date(Date.parse(a.start + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);

function Delta({ was, now }: { was: number | null; now: number | null }) {
  const c = change({ was, now });
  if (c === null) return null;
  const flat = Math.abs(c) < 0.05, Icon = flat ? Minus : c < 0 ? ArrowDownRight : ArrowUpRight;
  return <span className={'an-delta ' + (flat ? '' : c < 0 ? 'bad' : 'good')}><Icon size={14} aria-hidden />{pct(c)}</span>;
}
function Tile({ k }: { k: Kpi }) {
  return <div className="kpi an-kpi"><span className="kpi-label">{k.label}</span><strong>{show(k.now)}</strong>
    <span className="an-was">{k.now === null && k.was === null ? 'нет данных' : `было ${show(k.was)}`} {k.skewed ? <small>из-за одного ролика</small> : <Delta {...k} />}</span><small className="kpi-note">{k.hint}</small></div>;
}
const Guess = () => <em className="an-guess">предположение</em>;
function Notes({ title, items }: { title: string; items: Finding[] }) {
  return <section className="members-card"><div className="card-head"><h2>{title}</h2></div>
    {items.length ? <ul className="an-notes">{items.map(f => <li key={f.title} className={f.tone}><b>{f.title}</b>{f.basis === 'guess' && <Guess />}<p>{f.text}</p></li>)}</ul> : <p className="empty-line">Заметных отличий нет.</p>}</section>;
}
function Todo({ title, kind, items, empty = 'Явных слабых мест в цифрах нет.' }: { title: string; kind: Advice['kind']; items: Advice[]; empty?: string }) {
  const list = items.filter(i => i.kind === kind).slice(0, 4), Icon = kind === 'fix' ? Wrench : Plus;
  return <section className="members-card an-todo"><div className="card-head"><h2>{title}</h2></div>
    {list.length ? <ul className="an-notes">{list.map(f => <li key={f.title}><Icon size={14} aria-hidden /><b>{f.title}</b>{f.basis === 'guess' && <Guess />}<p>{f.text}</p></li>)}</ul> : <p className="empty-line">{empty}</p>}</section>;
}

type Bar = { key: string; label: string; title: string; views: number; now: boolean; href: string | null };
/** One column per video; for 90 days one column per week (median), otherwise the columns get too thin to read. */
function Chart({ a }: { a: Analysis }) {
  const [hover, setHover] = useState<number | null>(null);
  const bars: Bar[] = useMemo(() => {
    const seen = a.chart.filter(r => r.views !== null);
    if (a.period < 90) return seen.map(r => ({ key: r.id, label: short(r.day), title: r.title, views: r.views!, now: r.day >= a.start, href: r.permalink }));
    const weeks = new Map<string, Reel[]>();
    // Weeks are counted from the border between the periods, so no column mixes both.
    for (const r of seen) { const w = Math.floor((Date.parse(r.day) - Date.parse(a.start)) / 6048e5); const k = new Date(Date.parse(a.start) + w * 6048e5).toISOString().slice(0, 10); weeks.set(k, [...(weeks.get(k) ?? []), r]); }
    return [...weeks].map(([k, l]) => ({ key: k, label: 'неделя с ' + short(k), title: `обычный ролик, роликов: ${l.length}`, views: median(l.map(r => r.views))!, now: k >= a.start, href: null }));
  }, [a]);
  if (bars.length < 2) return null;
  const typical = median(bars.map(b => b.views))!, top = nice(Math.min(Math.max(...bars.map(b => b.views)), typical * 5));
  const h = hover === null ? null : bars[hover];
  const nowCount = bars.filter(b => b.now).length;
  return <section className="members-card an-chart"><div className="card-head"><h2>{a.period < 90 ? 'Просмотры каждого ролика' : 'Обычный ролик по неделям'}</h2>
    <span className="an-legend"><i className="was" />прошлый период<i className="now" />этот период</span></div>
    <div className="an-tip" aria-live="polite">{h ? <><b>{h.views.toLocaleString('ru-RU')}</b> {h.label} · {h.title}</> : 'Наведите или нажмите на столбец'}</div>
    <div className="an-plot" onMouseLeave={() => setHover(null)}>
      {[1, 0.5].map(t => <span key={t} className="an-grid" style={{ bottom: t * 100 + '%' }}><small>{num(top * t)}</small></span>)}
      <div className="an-cols-row">{bars.map((b, i) => <button type="button" key={b.key} className={'an-col ' + (b.now ? 'now' : 'was') + (hover === i ? ' on' : '')} aria-label={`${b.label}, ${b.title}: ${b.views} просмотров`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}>
        {b.views > top && <small className="an-over" aria-hidden>↑</small>}<i style={{ height: Math.max(1, Math.min(100, b.views / top * 100)) + '%' }} /></button>)}</div>
    </div>
    <div className="an-axis"><span>{bars[0].label}</span>{nowCount > 0 && nowCount < bars.length && <span style={{ left: `calc(46px + (100% - 46px) * ${(bars.length - nowCount) / bars.length})` }} className="mid">{short(a.start)}</span>}<span>{bars.at(-1)!.label}</span></div>
    {bars.some(b => b.views > top) && <p className="hint">Стрелка: столбец выше шкалы, точное число по нажатию.</p>}
  </section>;
}
function nice(v: number) { const p = 10 ** Math.floor(Math.log10(Math.max(v, 1))); return Math.ceil(v / p * 2) / 2 * p; }

function Groups({ title, rows, dots }: { title: string; rows: Group[]; dots?: boolean }) {
  return <section className="members-card"><div className="card-head"><h2>{title}</h2><span className="hint">обычный ролик, просмотры</span></div>
    {rows.length ? <div className="table-wrap"><table className="ntable members-table"><thead><tr><th /><th>Роликов</th><th>Было</th><th>Стало</th><th /></tr></thead>
      <tbody>{rows.map(g => <tr key={g.name}><td>{dots ? <span className="person"><i className="dot" style={{ background: color(g.name) }} />{g.name}</span> : g.name}</td><td>{g.nowN}<small> / {g.wasN}</small></td><td>{show(g.was)}</td><td><b>{show(g.now)}</b></td>
        <td>{g.wasN >= 3 && g.nowN >= 3 ? <Delta was={g.was} now={g.now} /> : <small title="Меньше трёх роликов в одном из периодов">мало</small>}</td></tr>)}</tbody></table></div> : <p className="empty-line">Ролики ещё не связаны с календарём.</p>}</section>;
}

const SORTS = { best: 'Лучшие', worst: 'Слабые', talk: 'По комментариям', date: 'По дате' } as const;
function Reels({ a }: { a: Analysis }) {
  const [sort, setSort] = useState<keyof typeof SORTS>('best');
  const [open, setOpen] = useState(false);
  const list = useMemo(() => {
    const low = (v: number | null) => v ?? -1;
    if (sort === 'date') return a.reels;
    if (sort === 'worst') return a.reels.filter(r => r.views !== null && a.ageOf(r) >= 3).sort((x, y) => x.views! - y.views!);
    return [...a.reels].sort((x, y) => (sort === 'best' ? low(y.views) - low(x.views) : low(y.comments) - low(x.comments)));
  }, [a, sort]);
  return <section className="members-card"><div className="card-head"><h2>Ролики за период</h2></div>
    <div className="who-chips" role="group" aria-label="Порядок">{(Object.keys(SORTS) as (keyof typeof SORTS)[]).map(k => <button type="button" key={k} aria-pressed={k === sort} className={'who-chip ' + (k === sort ? 'on' : '')} onClick={() => setSort(k)}>{SORTS[k]}</button>)}</div>
    <div className="table-wrap"><table className="ntable an-reels"><thead><tr><th>Дата</th><th>Ролик</th><th>Актёр</th><th>Просмотры</th><th>Комментарии</th><th>Лайки</th><th>Пересылки</th><th>Сохранения</th></tr></thead>
      <tbody>{list.slice(0, open ? undefined : 7).map(r => <tr key={r.id}><td>{short(r.day)}</td><td className="t">{r.permalink ? <a href={r.permalink} target="_blank" rel="noreferrer">{r.title}</a> : r.title}{a.ageOf(r) < 3 && <small> ещё набирает</small>}</td><td>{r.member ?? '—'}</td>
        <td><b>{show(r.views)}</b></td><td>{show(r.comments)}</td><td>{show(r.likes)}</td><td>{show(r.shares)}</td><td>{show(r.saves)}</td></tr>)}</tbody></table></div>
    {list.length > 7 && <button type="button" className="ghost-btn" onClick={() => setOpen(v => !v)}>{open ? 'Свернуть' : `Показать все · ${list.length}`}</button>}</section>;
}
