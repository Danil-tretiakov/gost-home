import assert from 'node:assert/strict';
import { build } from 'esbuild';

const out = await build({ entryPoints: ['lib/analytics.ts'], bundle: true, write: false, platform: 'neutral', format: 'esm', target: 'es2022' });
const { addDays, analyze, chance, change, median, num, themeOf } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);

const today = '2026-12-26';
/** One video a day; views come from a function of the age in days. */
const make = (views, extra = () => ({})) => Array.from({ length: 60 }, (_, i) => ({ id: String(i), permalink: null, title: 'Ролик ' + i, caption: '', day: addDays(today, -i), hour: 15, member: null,
  views: views(i), reach: null, likes: null, comments: null, shares: null, saves: null, avgWatchMs: null, skipRate: null, ...extra(i) }));
const run = (reels, more = {}) => analyze({ reels, snapshots: [], account: [], today, period: 30, ...more });
const titles = l => l.map(x => x.title).join('\n');

assert.equal(median([3, null, 1, 2]), 2);
assert.equal(median([null]), null);
assert.equal(change({ was: 0, now: 5 }), null, 'no percentage from zero');
assert.ok(chance([1, 2, 3], [1, 2, 3]) > 0.99);
assert.ok(chance([1, 2, 3, 4, 5, 6], [11, 12, 13, 14, 15, 16]) < 0.01);
assert.equal(num(3_600_000), '3,6 млн');
assert.equal(themeOf({ title: 'Вилла Акара, интервью с Ольгой, часть 1', caption: '' }), 'Интервью и диалоги');

// A real fall is reported; what Instagram did not send stays null and is never turned into a cause.
const fall = run(make(i => (i < 30 ? 1000 : 3000) + i * 7));
assert.equal(fall.verdict.tone, 'bad');
assert.equal(fall.kpis.find(k => k.key === 'comments').now, null, 'missing is not zero');
assert.doesNotMatch(fall.kpis.find(k => k.key === 'comments').hint, /всего/);
assert.equal(fall.kpis.find(k => k.key === 'followers').now, null);
assert.match(titles(fall.findings), /Удержание пока не видно/);
assert.doesNotMatch(titles(fall.findings), /листают|Смотрят меньше/);

// Same level with noise is not called a fall; too few videos give no conclusions at all.
assert.equal(run(make(i => 1000 + (i * 7919) % 900)).verdict.tone, 'info');
const few = run(make(i => 1000 + i).slice(0, 34));
assert.match(few.verdict.title, /мало данных/);
assert.deepEqual([few.findings.length, few.advice.length], [0, 0]);

// One viral video does not turn a stable account into a fall.
const viral = run(make(i => (i === 54 ? 3_600_000 : 2000 + (i * 7919) % 900)));
assert.equal(viral.verdict.tone, 'info');
assert.equal(viral.kpis.find(k => k.key === 'views').skewed, true);
assert.match(titles(viral.findings), /Один ролик дал/);

// Videos younger than 3 days are left out of the comparison.
assert.equal(run(make(i => (i < 3 ? 1 : 2000 + i))).fresh, 3);
assert.ok(run(make(i => (i < 3 ? 1 : 2000 + i))).kpis[0].now > 1990);

// Retention and new viewers, once Instagram sends them.
const days = Array.from({ length: 61 }, (_, i) => ({ day: addDays(today, -i), followers: 3500, views: 1, reach: i < 30 ? 1000 : 2000, reachFollowers: 500, reachNonFollowers: i < 30 ? 500 : 1500, follows: 5, unfollows: 1 }));
const watch = run(make(i => (i < 30 ? 1000 : 3000) + i, i => ({ skipRate: i < 30 ? 55 : 45, avgWatchMs: i < 30 ? 6000 : 8000 })), { account: days });
assert.match(titles(watch.findings), /Чаще листают/);
assert.match(titles(watch.findings), /Новым людям показывают реже/);
assert.match(titles(watch.advice), /первые 3 секунды/);
assert.ok(watch.advice.filter(a => a.kind === 'fix').every(a => a.basis === 'guess'), 'a cure is a guess until it is tried');

// Equal-age comparison from daily snapshots replaces the note about age.
const reels = make(i => (i < 30 ? 1000 : 3000) + i);
const aged = run(reels, { snapshots: reels.map((r, i) => ({ id: r.id, day: addDays(r.day, 3), views: i < 30 ? 500 : 900 })) });
assert.match(titles(aged.findings), /За первые 3 дня/);
assert.doesNotMatch(titles(aged.findings), /из-за возраста/);

// Unfinished days of the account and a half-read history never look like a fall.
const late = run(make(i => 2000 + i), { account: days.map((d, i) => ({ ...d, reach: i < 3 ? 0 : 1000 })) });
assert.deepEqual([late.kpis.find(k => k.key === 'reach').was, late.kpis.find(k => k.key === 'reach').now], [1000, 1000]);
const half = run(make(i => (i < 30 || i > 50 ? 1000 + i : null)));
assert.match(half.verdict.text, /ещё не отдал/);
assert.equal(half.advice.length, 0);
console.log('analytics: ok');
