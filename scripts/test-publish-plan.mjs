import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(entry) {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'neutral', format: 'esm', target: 'es2022' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}
const { publishPlan, resyncChanges } = await load('lib/publish-plan.ts');
const { DEFAULT_PLAN } = await load('lib/plan-settings.ts');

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
console.log('publish-plan: ok');
