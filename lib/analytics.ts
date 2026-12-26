/**
 * «Аналитика»: figures, before/after comparison, findings and recommendations. Pure code, no AI and no network.
 * Rules (Данил, 26 Dec 2026): only real figures; a missing metric stays null, never 0; a cause that figures do not prove is marked «предположение».
 * The typical Reels is the MEDIAN: one viral video (3.6 mln on 2 Nov 2026) makes sums and averages useless for comparison.
 */
export type Reel = {
  id: string; permalink: string | null; title: string; caption: string; day: string; hour: number; member: string | null;
  views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null;
  avgWatchMs: number | null; skipRate: number | null;
};
export type Snapshot = { id: string; day: string; views: number | null };
export type AccountDay = {
  day: string; followers: number | null; views: number | null; reach: number | null; reachFollowers: number | null; reachNonFollowers: number | null;
  follows: number | null; unfollows: number | null;
};
export type Pair = { was: number | null; now: number | null };
export type Kpi = Pair & { key: string; label: string; hint: string; /** One viral video makes the two sums incomparable: no percentage is shown. */ skewed?: boolean };
export type Finding = { tone: 'good' | 'bad' | 'info'; basis: 'fact' | 'guess'; title: string; text: string };
export type Advice = { kind: 'fix' | 'add'; basis: 'fact' | 'guess'; title: string; text: string };
export type Group = { name: string; was: number | null; now: number | null; wasN: number; nowN: number; comments: number | null };

export const PERIODS = [7, 30, 90] as const;
export type Period = typeof PERIODS[number];
/** Instagram completes figures within 48 hours, so videos younger than this are not compared. */
export const FRESH_DAYS = 3;
const MIN_COMPARE = 5, MIN_GROUP = 4;

export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const known = (v: (number | null)[]) => v.filter((x): x is number => x !== null && Number.isFinite(x));
export function median(v: (number | null)[]): number | null {
  const a = known(v).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
const sum = (v: (number | null)[]) => { const a = known(v); return a.length ? a.reduce((x, y) => x + y, 0) : null; };
export const change = (p: Pair) => (p.was !== null && p.now !== null && p.was > 0 ? (p.now - p.was) / p.was : null);

/** Two-sided Mann–Whitney test (normal approximation, average ranks): could two sets of videos differ this much by chance? */
export function chance(a: number[], b: number[]): number {
  const n = a.length, m = b.length;
  if (!n || !m) return 1;
  const all = [...a.map(v => ({ v, a: true })), ...b.map(v => ({ v, a: false }))].sort((x, y) => x.v - y.v);
  let ranks = 0, ties = 0;
  for (let i = 0; i < all.length;) {
    let j = i;
    while (j < all.length && all[j].v === all[i].v) j++;
    for (let k = i; k < j; k++) if (all[k].a) ranks += (i + j + 1) / 2;
    ties += (j - i) ** 3 - (j - i);
    i = j;
  }
  const u = ranks - n * (n + 1) / 2, t = n + m;
  const sd = Math.sqrt(n * m / 12 * (t + 1 - ties / (t * (t - 1))));
  if (!sd) return 1;
  const z = Math.max(0, Math.abs(u - n * m / 2) - 0.5) / sd;
  const k = 1 / (1 + 0.2316419 * z);
  const tail = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * k * (0.31938153 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return Math.min(1, 2 * tail);
}

const THEMES: [string, RegExp][] = [
  ['Интервью и диалоги', /интервью|диалог|опрос/i],
  ['Сериал', /сериал|част[ьи]\s*№?\s*\d/i],
  ['Места и жизнь на острове', /кафе|ресторан|пляж|бич|клуб|храм|рынок|фитнес|район/i],
  ['Обзоры недвижимости', /вилл|жк|комплекс|квартир|кондо|апарт|недвижим|дом/i],
];
/** Theme by words in the title, then in the first line of the caption. */
export function themeOf(r: Pick<Reel, 'title' | 'caption'>): string {
  for (const text of [r.title, r.caption.split('\n')[0]]) for (const [name, re] of THEMES) if (re.test(text)) return name;
  return 'Другое';
}
const asks = (r: Reel) => /коммент|напиши|пиши(те)?\b|\?/i.test(r.caption);
const per1000 = (r: Reel, v: number | null) => (v !== null && r.views ? v / r.views * 1000 : null);
const spread = (r: Reel) => (r.shares === null || r.saves === null ? null : per1000(r, r.shares + r.saves));

export const num = (n: number) => {
  const cut = (v: number) => (Math.round(v * 10) / 10).toLocaleString('ru-RU');
  return n >= 999_500 ? cut(n / 1e6) + ' млн' : n >= 10_000 ? cut(n / 1e3) + ' тыс.' : (n < 20 ? Math.round(n * 10) / 10 : Math.round(n)).toLocaleString('ru-RU');
};
export const pct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v * 100))}%`;
export const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 100, b = n % 10;
  return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many}`;
};
const viewsN = (n: number) => (n >= 10_000 ? `${num(n)} просмотров` : plural(Math.round(n), 'просмотр', 'просмотра', 'просмотров').replace(/^\d+/, num(Math.round(n))));
const reelsN = (n: number) => plural(n, 'ролик', 'ролика', 'роликов');
const shortTitle = (r: Reel) => `«${r.title.length > 60 ? r.title.slice(0, 57).trimEnd() + '…' : r.title}»`;

export function analyze(input: { reels: Reel[]; snapshots: Snapshot[]; account: AccountDay[]; today: string; period: Period }) {
  const { today, period } = input;
  const start = addDays(today, 1 - period), prevStart = addDays(start, -period), settled = addDays(today, -FRESH_DAYS);
  const reels = [...input.reels].sort((a, b) => b.day.localeCompare(a.day) || b.hour - a.hour);
  const now = reels.filter(r => r.day >= start && r.day <= today), was = reels.filter(r => r.day >= prevStart && r.day < start);
  const ripe = (l: Reel[]) => l.filter(r => r.day <= settled && r.views !== null);
  const nowR = ripe(now), wasR = ripe(was);
  const fresh = now.length - now.filter(r => r.day <= settled).length;
  const med = (f: (r: Reel) => number | null): Pair => ({ was: median(wasR.map(f)), now: median(nowR.map(f)) });

  // Instagram completes a day within 48 hours: the last days would look like a fall.
  const accNow = input.account.filter(d => d.day >= start && d.day <= settled), accWas = input.account.filter(d => d.day >= prevStart && d.day < start);
  /** An account metric is compared only when both periods are almost completely covered; averages per day keep them comparable. */
  const perDay = (f: (d: AccountDay) => number | null): Pair | null => {
    const a = known(accNow.map(f)), b = known(accWas.map(f)), enough = (n: number, days: number) => n >= Math.max(3, Math.floor(days * 0.8));
    return enough(a.length, period - FRESH_DAYS) && enough(b.length, period) ? { now: sum(a)! / a.length, was: sum(b)! / b.length } : null;
  };

  const typical = med(r => r.views);
  const talked = sum(now.map(r => r.comments));
  const kpis: Kpi[] = [{ key: 'typical', label: 'Обычный ролик', hint: 'просмотров, медиана', ...typical }];
  kpis.push({ key: 'views', label: 'Все просмотры', hint: `роликов: ${now.length}, было ${was.length}`, was: sum(was.map(r => r.views)), now: sum(now.map(r => r.views)) });
  const reach = perDay(d => d.reach);
  kpis.push(reach ? { key: 'reach', label: 'Охват в день', hint: 'весь аккаунт, в среднем', ...reach } : { key: 'reach', label: 'Охват ролика', hint: 'людей, медиана', ...med(r => r.reach) });
  kpis.push({ key: 'comments', label: 'Комментарии', hint: talked === null ? 'на обычный ролик' : `на обычный ролик, всего ${num(talked)}`, ...med(r => r.comments) });
  kpis.push({ key: 'spread', label: 'Пересылки и сохранения', hint: 'на 1 000 просмотров', ...med(spread) });
  const gained = perDay(d => (d.follows === null || d.unfollows === null ? null : d.follows - d.unfollows));
  kpis.push({ key: 'followers', label: 'Прирост подписчиков', hint: 'в день, за вычетом отписок', ...(gained ?? { was: null, now: null }) });

  // While the first reading is still going on, a period may have figures for only some of its videos.
  const read = (l: Reel[], ready: Reel[]) => ready.length >= l.filter(r => r.day <= settled).length * 0.8;
  const loading = !read(now, nowR) || !read(was, wasR);
  const enough = nowR.length >= MIN_COMPARE && wasR.length >= MIN_COMPARE && !loading;
  const diff = change(typical);
  const views = (l: Reel[]) => known(l.map(r => r.views));
  const real = enough && diff !== null && Math.abs(diff) >= 0.15 && chance(views(nowR), views(wasR)) < 0.1;
  const verdict = !enough
    ? { tone: 'info' as const, title: 'Пока мало данных для сравнения', text: loading ? 'Instagram ещё не отдал просмотры части роликов этих периодов.' : `Нужно хотя бы по ${MIN_COMPARE} роликов старше ${FRESH_DAYS} дней в каждом периоде. Сейчас ${nowR.length}, в прошлом ${wasR.length}.` }
    : { tone: real ? (diff! < 0 ? 'bad' as const : 'good' as const) : 'info' as const,
      title: real ? (diff! < 0 ? `Охваты упали: обычный ролик ${pct(diff!)}` : `Охваты выросли: обычный ролик ${pct(diff!)}`) : 'Заметного изменения охватов нет',
      text: `Обычный ролик набирал ${num(typical.was!)}, сейчас ${viewsN(typical.now!)}.${real ? '' : ' При таком разбросе между роликами разница может быть случайной.'}` };

  const findings: Finding[] = [], advice: Advice[] = [];
  const all = [...wasR, ...nowR], base = median(all.map(r => r.views));
  const down = real && diff! < 0;

  // 1. One viral video hides or fakes the trend.
  const total = kpis[1], star = [...was, ...now].filter(r => r.views !== null).sort((a, b) => b.views! - a.views!)[0];
  if (enough && star && base && star.views! >= base * 10) {
    const inNow = star.day >= start, side = (inNow ? total.now : total.was)!;
    if (star.views! / side >= 0.3) total.skewed = true;
    if (total.skewed) findings.push({ tone: 'info', basis: 'fact', title: `Один ролик дал ${Math.round(star.views! / side * 100)}% просмотров ${inNow ? 'этого' : 'прошлого'} периода`,
      text: `${shortTitle(star)}: ${num(star.views!)}. Поэтому общую сумму сравнивать нельзя, смотрите на обычный ролик.` });
  }
  // Was the previous period itself usual? A fall after an unusually strong month is a return to normal, not a breakdown.
  const before = ripe(reels.filter(r => r.day >= addDays(prevStart, -period) && r.day < prevStart)), beforeMed = median(views(before));
  if (real && before.length >= MIN_COMPARE && beforeMed && Math.abs(typical.now! - beforeMed) < Math.abs(typical.now! - typical.was!) / 2) findings.push({ tone: 'info', basis: 'fact',
    title: down ? 'Прошлый период был сильнее обычного' : 'Прошлый период был слабее обычного', text: `До него обычный ролик набирал ${num(beforeMed)}, потом ${num(typical.was!)}, сейчас ${num(typical.now!)}.` });
  // How often a video takes off: twice the usual views of both periods.
  if (real && base) {
    const hits = (l: Reel[]) => l.filter(r => r.views! >= base * 2).length;
    findings.push({ tone: down ? 'bad' : 'good', basis: 'fact', title: `Сильных роликов ${hits(nowR)} из ${nowR.length}, было ${hits(wasR)} из ${wasR.length}`, text: `Сильный здесь: от ${viewsN(base * 2)}, вдвое больше обычного.` });
  }
  // 2. The same comparison at an equal age, once daily snapshots exist: older videos had more time to collect views.
  const at3 = new Map(input.snapshots.filter(s => s.views !== null).map(s => [s.id + s.day, s.views!]));
  const early = (l: Reel[]) => known(l.map(r => at3.get(r.id + addDays(r.day, 3)) ?? null));
  const eNow = early(nowR), eWas = early(wasR);
  if (eNow.length >= MIN_COMPARE && eWas.length >= MIN_COMPARE) {
    const p = { was: median(eWas), now: median(eNow) }, c = change(p);
    if (c !== null) findings.push({ tone: Math.abs(c) < 0.15 ? 'info' : c < 0 ? 'bad' : 'good', basis: 'fact', title: `За первые 3 дня ролик набирает ${pct(c)}`, text: `Было ${num(p.was!)}, стало ${num(p.now!)}. Возраст роликов здесь одинаковый.` });
  } else if (down) findings.push({ tone: 'info', basis: 'guess', title: 'Часть разницы может быть из-за возраста', text: 'Прошлые ролики собирали просмотры дольше. Когда накопится история по дням, сайт сравнит их за одинаковый срок.' });

  // 3. Who sees the videos, and how they are watched.
  const share = perDay(d => (d.reachFollowers !== null && d.reachNonFollowers !== null && d.reachFollowers + d.reachNonFollowers > 0 ? d.reachNonFollowers / (d.reachFollowers + d.reachNonFollowers) : null));
  if (share && Math.abs(share.now! - share.was!) >= 0.05) {
    const less = share.now! < share.was!;
    findings.push({ tone: less ? 'bad' : 'good', basis: 'fact', title: `Новым людям показывают ${less ? 'реже' : 'чаще'}`, text: `Доля не подписчиков в охвате: было ${Math.round(share.was! * 100)}%, стало ${Math.round(share.now! * 100)}%.` });
    if (less) advice.push({ kind: 'fix', basis: 'guess', title: 'Делать первый кадр понятным новому человеку', text: 'Место, цена или вопрос сразу на экране, без отсылок к прошлым частям.' });
  }
  const has = (f: (r: Reel) => number | null) => known(nowR.map(f)).length >= MIN_COMPARE && known(wasR.map(f)).length >= MIN_COMPARE;
  const skip = med(r => r.skipRate), watch = med(r => r.avgWatchMs), watchDiff = change(watch);
  const skipUp = has(r => r.skipRate) && skip.now! - skip.was! >= 3, watchDown = has(r => r.avgWatchMs) && watchDiff !== null && watchDiff <= -0.1;
  if (skipUp) {
    findings.push({ tone: 'bad', basis: 'fact', title: 'Чаще листают в первые 3 секунды', text: `Было ${num(skip.was!)}%, стало ${num(skip.now!)}% просмотров.` });
    advice.push({ kind: 'fix', basis: 'guess', title: 'Переделать первые 3 секунды', text: 'Начинать с самого сильного кадра и цифры, без приветствия и подводки.' });
  }
  if (watchDown) {
    findings.push({ tone: 'bad', basis: 'fact', title: `Смотрят меньше: ${pct(watchDiff!)} ко времени просмотра`, text: `В среднем было ${num(watch.was! / 1000)} с, стало ${num(watch.now! / 1000)} с.` });
    advice.push({ kind: 'fix', basis: 'guess', title: 'Ужать середину ролика', text: 'Убрать повторы и общие планы, следующий факт давать раньше.' });
  }
  if (down && has(r => r.avgWatchMs) && !watchDown && !skipUp) findings.push({ tone: 'info', basis: 'fact', title: 'Удержание не просело', text: `Среднее время просмотра: было ${num(watch.was! / 1000)} с, стало ${num(watch.now! / 1000)} с. Монтаж вряд ли главная причина.` });

  if (down && !has(r => r.avgWatchMs)) findings.push({ tone: 'info', basis: 'fact', title: 'Удержание пока не видно', text: 'Instagram не отдал время просмотра хотя бы по 5 роликов из каждого периода. Без него причину падения назвать нельзя.' });

  // 4. Publishing rhythm.
  const emptyDays = (from: string, to: string, l: Reel[]) => { const set = new Set(l.map(r => r.day)); let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (!set.has(d)) n++; return n; };
  const gapNow = emptyDays(start, addDays(today, -1), now), gapWas = emptyDays(prevStart, addDays(start, -1), was);
  const reachesBack = reels.length > 0 && reels.at(-1)!.day <= prevStart;
  if (reachesBack && gapNow > gapWas && gapNow >= Math.max(2, period * 0.07)) {
    findings.push({ tone: 'bad', basis: 'fact', title: `Дней без ролика: ${gapNow}`, text: `В прошлом периоде было ${gapWas}.` });
    advice.push({ kind: 'fix', basis: 'guess', title: 'Закрыть пустые дни', text: 'Держать запас готовых роликов хотя бы на неделю.' });
  }

  // 5. Groups: where it is higher and lower.
  const groupBy = (key: (r: Reel) => string | null): Group[] => {
    const names = [...new Set([...was, ...now].map(key).filter((x): x is string => !!x))];
    return names.map(name => {
      const a = wasR.filter(r => key(r) === name), b = nowR.filter(r => key(r) === name);
      return { name, was: median(a.map(r => r.views)), now: median(b.map(r => r.views)), wasN: a.length, nowN: b.length, comments: median(b.map(r => r.comments)) };
    }).filter(g => g.wasN + g.nowN > 0).sort((x, y) => (y.now ?? -1) - (x.now ?? -1));
  };
  const members = groupBy(r => r.member), themes = groupBy(r => themeOf(r));
  /** One group against all other videos of both periods. */
  const versus = (test: (r: Reel) => boolean) => {
    const a = all.filter(test), b = all.filter(r => !test(r));
    if (a.length < MIN_GROUP || b.length < MIN_GROUP) return null;
    const m = median(views(a))!, o = median(views(b))!;
    return { n: a.length, m, o, ratio: o ? m / o : 1, p: chance(views(a), views(b)) };
  };
  const rated = themes.filter(t => t.name !== 'Другое').map(t => ({ name: t.name, v: versus(r => themeOf(r) === t.name) })).filter((x): x is { name: string; v: NonNullable<typeof x.v> } => !!x.v).sort((a, b) => b.v.ratio - a.v.ratio);
  const best = rated[0], worst = rated.at(-1);
  if (best && best.v.ratio >= 1.3) {
    const sure = best.v.p < 0.1;
    if (sure) findings.push({ tone: 'good', basis: 'fact', title: `Лучше заходит тема «${best.name}»`, text: `Обычно ${viewsN(best.v.m)} против ${num(best.v.o)} у остальных, ${reelsN(best.v.n)}.` });
    const proven = best.v.n >= 8 && best.v.p < 0.05; // five lucky videos are not yet a reason to change the plan
    advice.push({ kind: 'add', basis: proven ? 'fact' : 'guess', title: `${proven ? 'Снимать больше' : 'Проверить ещё 3–4 роликами'}: «${best.name}»`, text: `Обычный ролик темы: ${viewsN(best.v.m)}, у остальных ${num(best.v.o)}.${proven ? '' : ' Роликов мало или разброс большой, это ещё не закономерность.'}` });
  }
  if (worst && worst !== best && worst.v.ratio <= 0.7 && worst.v.p < 0.1) {
    findings.push({ tone: 'bad', basis: 'fact', title: `Слабее заходит тема «${worst.name}»`, text: `Обычно ${viewsN(worst.v.m)} против ${num(worst.v.o)} у остальных, ${reelsN(worst.v.n)}.` });
    advice.push({ kind: 'fix', basis: 'guess', title: `Изменить подачу темы «${worst.name}»`, text: 'Другое начало и заголовок. Если 3–4 новых ролика не поднимутся, снимать тему реже.' });
  }
  const dropped = members.filter(m => m.wasN >= MIN_GROUP && m.nowN >= MIN_GROUP && change(m) !== null && change(m)! <= -0.3).sort((a, b) => change(a)! - change(b)!)[0];
  if (dropped) {
    findings.push({ tone: 'bad', basis: 'fact', title: `Сильнее всего просели ролики, где ${dropped.name}`, text: `Обычный ролик: было ${num(dropped.was!)}, стало ${num(dropped.now!)}. Тема это, подача или совпадение, цифры не показывают.` });
    const top = [...nowR, ...wasR].filter(r => r.member === dropped.name).sort((a, b) => b.views! - a.views!)[0];
    advice.push({ kind: 'fix', basis: 'guess', title: `${dropped.name}: вернуться к тому, что работало`, text: `Взять за образец ${shortTitle(top)}, ${viewsN(top.views!)}.` });
  }

  // 6. What to add.
  if (star && base && star.views! >= base * 4) advice.push({ kind: 'add', basis: 'guess', title: 'Снять продолжение самого сильного ролика', text: `${shortTitle(star)}: ${viewsN(star.views!)}, обычный ролик набирает ${num(base)}. Тот же приём, новый объект.` });
  const talk = all.filter(r => r.comments !== null), withAsk = talk.filter(asks).map(r => r.comments!), noAsk = talk.filter(r => !asks(r)).map(r => r.comments!);
  if (talk.length >= 8 && withAsk.length < talk.length / 2) advice.push({ kind: 'add', basis: 'guess', title: 'Задавать вопрос в подписи', text: `Вопрос или просьба написать есть у ${withAsk.length} из ${talk.length} роликов.${withAsk.length >= MIN_GROUP ? ` С ними обычно ${num(median(withAsk)!)} комментариев, без них ${num(median(noAsk)!)}.` : ''}` });
  const sendable = all.filter(r => spread(r) !== null && r.views! >= (base ?? 0)).sort((a, b) => spread(b)! - spread(a)!)[0];
  const usual = median(all.map(spread));
  if (sendable && usual && spread(sendable)! >= usual * 2) advice.push({ kind: 'add', basis: 'fact', title: 'Больше роликов, которые пересылают', text: `${shortTitle(sendable)}: ${num(spread(sendable)!)} пересылок и сохранений на 1 000 просмотров, обычно ${num(usual)}.` });
  const slots = ([['до 13:00', 0, 13], ['с 13:00 до 17:00', 13, 17], ['после 17:00', 17, 24]] as const).map(([name, a, b]) => ({ name, v: versus(r => r.hour >= a && r.hour < b) })).filter(s => s.v && s.v.n >= 6 && s.v.ratio >= 1.3 && s.v.p < 0.1).sort((a, b) => b.v!.ratio - a.v!.ratio)[0];
  if (slots) advice.push({ kind: 'add', basis: 'guess', title: `Проверить выкладку ${slots.name}`, text: `В это время обычный ролик набирает ${num(slots.v!.m)}, в остальное ${num(slots.v!.o)}. Время Пхукета, ${reelsN(slots.v!.n)}.` });

  const chartStart = addDays(today, 1 - period * 2);
  return { period, start, prevStart, today, kpis, verdict, findings: enough ? findings : [], advice: enough ? advice : [], members, themes, fresh,
    counts: { now: now.length, was: was.length }, reels: now, chart: reels.filter(r => r.day >= chartStart && r.day <= today).reverse(), ageOf: (r: Reel) => daysBetween(r.day, today) };
}
export type Analysis = ReturnType<typeof analyze>;
