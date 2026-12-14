import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(entry) {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'neutral', format: 'esm', target: 'es2022' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}
const { publishPlan, resyncChanges } = await load('lib/publish-plan.ts');
const { DEFAULT_PLAN, planForMonth } = await load('lib/plan-settings.ts');

const reel = (id, member, status, planned, published = null) => ({ id, revision: 1, type: 'reel', primaryMember: member, productionStatus: status, plannedPublishDate: planned, publishedAt: published });
// Situation of 3 Dec 2026: Юля went out on 2 Dec instead of Лиза, five videos were stuck on 2 Dec.
const items = [
  reel('p1', 'Юля', 'published', '2026-11-30', '2026-11-30'),
  reel('p2', 'Марк', 'published', '2026-12-01', '2026-12-01'),
  reel('p3', 'Юля', 'published', null, '2026-12-02'),
  reel('a', 'Лиза', 'editing', '2026-12-02'), reel('b', 'Марк', 'editing', '2026-12-02'), reel('c', 'Лиза', 'shot', '2026-12-02'),
  reel('d', 'Андрей', 'editing', '2026-12-02'), reel('e', 'Лиза', 'approved', '2026-12-02'), reel('f', 'Лада', 'editing', '2026-12-03'),
  reel('g', 'Юля', 'editing', '2026-12-10'), reel('h', 'Александр', 'planned', null),
  { ...reel('y', 'Андрей', 'editing', null), type: 'youtube' },
];
const today = '2026-12-03';
const slots = publishPlan(items, today, DEFAULT_PLAN, 60);

// One Reels per day, consecutive days.
assert.equal(new Set(slots.map(s => s.date)).size, slots.length);
// Every video to publish gets exactly one day; YouTube and published items are not scheduled.
const placed = slots.filter(s => s.itemId).map(s => s.itemId);
assert.deepEqual([...placed].sort(), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
// Today's prepared video stays today.
assert.equal(slots[0].itemId, 'f');
// Юля: every 3 days from her real 2 Dec publication.
const yulia = slots.filter(s => s.member === 'Юля' && s.date.startsWith('2026-12')).map(s => s.date);
assert.equal(yulia[0], '2026-12-05');
for (let k = 1; k < yulia.length; k++) assert.equal((Date.parse(yulia[k]) - Date.parse(yulia[k - 1])) / 864e5, 3);
// Nobody twice in a row in December.
const dec = slots.filter(s => s.date.startsWith('2026-12'));
for (let k = 1; k < dec.length; k++) assert.notEqual(dec[k].member, dec[k - 1].member, dec[k].date);
// December quotas incl. the published ones: Юля 10, Лиза 10, Андрей 3, Лада 2, Марк closes the rest.
const count = m => dec.filter(s => s.member === m).length + items.filter(i => i.publishedAt?.startsWith('2026-12') && i.primaryMember === m).length;
assert.equal(count('Юля'), 10); assert.equal(count('Лиза'), 10); assert.equal(count('Андрей'), 3); assert.equal(count('Лада'), 2);
// The most ready Лиза video goes first.
assert.equal(slots.find(s => s.member === 'Лиза').itemId, 'e');
// Resync touches only what moves.
const changes = resyncChanges(items, today, DEFAULT_PLAN);
assert.ok(!changes.some(c => c.id === 'f' || c.id === 'y' || c.id.startsWith('p')));
assert.ok(changes.every(c => c.date && c.date >= today));
// Situation of 14 Dec 2026 (Данил: «чтобы завтра Лиза не была … через один лучше не делать»): Лиза out on 13 Dec,
// Александр's video prepared for today, new norms Лиза 10, Марк 5 in December, Андрей 3.
{
  const norms = { reelsPerMonth: 30, youtubePerMonth: 2, yuliaIntervalDays: 5, members: { 'Юля': 6, 'Лиза': 10, 'Марк': 4, 'Андрей': 3, 'Лада': 3, 'Александр': 4 } };
  const out = [['11-21', 'Лиза'], ['11-22', 'Марк'], ['11-23', 'Юля'], ['11-24', 'Марк'], ['11-25', 'Лада'], ['11-26', 'Юля'], ['11-27', 'Марк'], ['11-28', 'Андрей'], ['11-29', 'Лиза'], ['11-30', 'Юля'],
    ['12-01', 'Марк'], ['12-02', 'Юля'], ['12-03', 'Лиза'], ['12-04', 'Александр'], ['12-05', 'Лада'], ['12-06', 'Лиза'], ['12-07', 'Юля'], ['12-08', 'Марк'], ['12-09', 'Лиза'], ['12-10', 'Андрей'],
    ['12-11', 'Марк'], ['12-12', 'Юля'], ['12-13', 'Лиза']].map(([d, m], k) => reel('o' + k, m, 'published', null, '2026-' + d));
  const waiting = [['12-14', 'Александр', 'approved'], ['12-15', 'Лиза', 'approved'], ['12-16', 'Лада', 'approved'], ['12-17', 'Юля', 'editing'], ['12-18', 'Лиза', 'editing'], ['12-19', 'Андрей', 'editing'],
    ['12-20', 'Александр', 'approved'], ['12-21', 'Лиза', 'editing'], ['12-22', 'Юля', 'editing'], ['12-23', 'Марк', 'approved'], ['12-26', 'Андрей', 'editing'], ['12-27', 'Юля', 'editing'], ['12-29', 'Александр', 'editing']]
    .map(([d, m, st], k) => reel('w' + k, m, st, '2026-' + d));
  const all = [...out, ...waiting];
  const plan14 = publishPlan(all, '2026-12-14', norms, 108); // to the end of March
  assert.equal(plan14[0].itemId, 'w0', 'today stays as prepared');
  assert.notEqual(plan14[1].member, 'Лиза', '15 Dec: not Лиза right after her 13 Dec post');
  for (let k = 1; k < plan14.length; k++) assert.notEqual(plan14[k].member, plan14[k - 1].member, 'twice in a row on ' + plan14[k].date);
  for (const month of ['2026-12', '2027-01', '2027-02', '2027-03']) {
    const got = m => plan14.filter(s => s.date.startsWith(month) && s.member === m).length + out.filter(i => i.publishedAt.startsWith(month) && i.primaryMember === m).length;
    for (const [m, n] of Object.entries(planForMonth(norms, month).members)) assert.equal(got(m), n, `${month} ${m}`);
  }
  // «Через один» (two days apart) only where the month quota leaves no other way: once in December and in January for Лиза.
  const liza = [...out.filter(i => i.primaryMember === 'Лиза').map(i => i.publishedAt), ...plan14.filter(s => s.member === 'Лиза').map(s => s.date)].sort();
  const close = liza.filter((d, k) => k > 0 && (Date.parse(d) - Date.parse(liza[k - 1])) / 864e5 < 3 && d >= '2026-12-14');
  assert.ok(close.filter(d => d.startsWith('2026-12')).length <= 1 && close.filter(d => d.startsWith('2027-01')).length <= 1, 'Лиза every other day: ' + close.join(', '));
  assert.deepEqual(waiting.map(i => plan14.find(s => s.itemId === i.id)?.date).filter(Boolean).length, waiting.length, 'every waiting video keeps a day');
}
console.log('publish-plan: ok');
