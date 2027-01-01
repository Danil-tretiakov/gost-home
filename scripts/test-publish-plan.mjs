import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(entry) {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'neutral', format: 'esm', target: 'es2022' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}
const { VACANT, calendarCounts, publishPlan, resyncChanges, overdueToPublish, hasPastDates } = await load('lib/publish-plan.ts');
const { DEFAULT_PLAN, parsePlanSettings, planForMonth } = await load('lib/plan-settings.ts');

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

  // 15 Dec 2026 (Данил: «если я забыл отметить, пусть отмечается выложенным, а то всё сбивается»): the dates stored by the
  // 14 Dec resync, then Александр's video of 14 Dec went out and nobody pressed «Выложено». Forgotten, the next day re-plans
  // everyone; marked on its day, nothing moves.
  const moved = new Map(resyncChanges(all, '2026-12-14', norms).map(c => [c.id, c.date]));
  const stored = all.map(i => moved.has(i.id) ? { ...i, plannedPublishDate: moved.get(i.id) } : i);
  assert.deepEqual(publishPlan(stored, '2026-12-14', norms, 108), plan14, 'stored dates are the 14 Dec plan');
  const forgotten = publishPlan(stored, '2026-12-15', norms, 107);
  assert.notDeepEqual(forgotten.map(s => s.member), plan14.slice(1).map(s => s.member), 'a forgotten mark shifts the plan (the old behaviour)');
  const marked = overdueToPublish(stored, '2026-12-15');
  assert.deepEqual(marked.map(i => i.id), ['w0'], 'only the 14 Dec video is overdue');
  const after = stored.map(i => marked.includes(i) ? { ...i, productionStatus: 'published', publishedAt: i.plannedPublishDate } : i);
  assert.deepEqual(publishPlan(after, '2026-12-15', norms, 107), plan14.slice(1), 'marked on its day: every later day stays as planned');
  assert.deepEqual(resyncChanges(after, '2026-12-15', norms), [], 'and no stored date has to change');
  assert.equal(hasPastDates(stored, '2026-12-15'), true);
  assert.equal(hasPastDates(after, '2026-12-15'), false);
}

// 22 Dec 2026: Юля and Марк are out (0). Their days stay free instead of going to Марк or over anybody's quota.
{
  const norms = { reelsPerMonth: 30, youtubePerMonth: 2, yuliaIntervalDays: 5, members: { 'Юля': 0, 'Лиза': 10, 'Марк': 0, 'Андрей': 4, 'Лада': 0, 'Александр': 4 } };
  const names = ['Марк', 'Юля', 'Лиза', 'Александр', 'Лада', 'Лиза', 'Юля', 'Марк', 'Лиза', 'Андрей', 'Марк', 'Юля', 'Лиза', 'Александр', 'Лада', 'Лиза', 'Юля', 'Андрей', 'Лиза', 'Александр', 'Андрей'];
  const out = names.map((m, k) => reel('v' + k, m, 'published', null, '2026-12-' + String(k + 1).padStart(2, '0')));
  const waiting = ['Лиза', 'Лиза', 'Александр', 'Андрей'].map((m, k) => reel('q' + k, m, 'editing', '2026-12-2' + (3 + k)));
  const plan22 = publishPlan([...out, ...waiting], '2026-12-22', norms, 101); // to the end of March
  assert.ok(plan22.every(s => s.member !== 'Марк' && s.member !== 'Юля'), 'paused actors get no day');
  assert.ok(plan22.every(s => s.member !== VACANT || !s.itemId), 'a free day has no video');
  const got = (month, m) => plan22.filter(s => s.date.startsWith(month) && s.member === m).length;
  assert.equal(got('2026-12', VACANT), 4);
  for (const [month, free] of [['2027-01', 13], ['2027-02', 10], ['2027-03', 13]]) {
    assert.equal(got(month, VACANT), free, month);
    for (const m of ['Лиза', 'Андрей', 'Александр']) assert.equal(got(month, m), norms.members[m], month + ' ' + m);
  }
  for (const i of waiting) assert.ok(plan22.some(s => s.itemId === i.id), i.id + ' keeps a day');
  // The stored dates are the plan itself, also with today's video pinned: a second resync moves nothing, the free days stay.
  const dates = new Map(plan22.filter(s => s.itemId).map(s => [s.itemId, s.date]));
  const kept = [...out, ...waiting.map(i => ({ ...i, plannedPublishDate: dates.get(i.id) }))];
  assert.equal(plan22[0].itemId, 'q0');
  assert.deepEqual(publishPlan(kept, '2026-12-22', norms, 101), plan22);
  assert.deepEqual(resyncChanges(kept, '2026-12-22', norms), []);
}

// 23 Dec 2026: Юля and Марк are back from January, December keeps its own targets (0 for both).
{
  const dec = { 'Юля': 0, 'Лиза': 10, 'Марк': 0, 'Андрей': 4, 'Лада': 0, 'Александр': 4 };
  const norms = parsePlanSettings({ reelsPerMonth: 30, youtubePerMonth: 2, yuliaIntervalDays: 5, members: { 'Юля': 6, 'Лиза': 10, 'Марк': 4, 'Андрей': 6, 'Лада': 0, 'Александр': 4 }, months: { '2026-12': dec } });
  assert.deepEqual(norms.months, { '2026-12': dec }, 'month targets survive a save');
  assert.equal(parsePlanSettings({ ...norms, months: { '2026-13': dec } }), null);
  assert.equal(parsePlanSettings({ ...norms, months: { '2026-12': { 'Кто-то': 1 } } }), null);
  const names = ['Марк', 'Юля', 'Лиза', 'Александр', 'Лада', 'Лиза', 'Юля', 'Марк', 'Лиза', 'Андрей', 'Марк', 'Юля', 'Лиза', 'Александр', 'Лада', 'Лиза', 'Юля', 'Андрей', 'Лиза', 'Александр', 'Андрей', 'Лиза'];
  const out = names.map((m, k) => reel('u' + k, m, 'published', null, '2026-12-' + String(k + 1).padStart(2, '0')));
  const plan23 = publishPlan([...out, reel('y12', 'Юля', 'editing', null), reel('k2', 'Марк', 'approved', null)], '2026-12-23', norms, 70);
  const got = (month, m) => plan23.filter(s => s.date.startsWith(month) && s.member === m).length;
  assert.equal(got('2026-12', 'Юля') + got('2026-12', 'Марк'), 0); assert.equal(got('2026-12', VACANT), 4);
  for (const [m, n] of Object.entries({ 'Юля': 6, 'Лиза': 10, 'Марк': 5, 'Андрей': 6, 'Александр': 4, [VACANT]: 0 })) assert.equal(got('2027-01', m), n, m);
  for (const id of ['y12', 'k2']) assert.ok(plan23.find(s => s.itemId === id).date.startsWith('2027-01'), id + ' goes out in January');
  for (let k = 1; k < plan23.length; k++) assert.notEqual(plan23[k].member, plan23[k - 1].member, plan23[k].date);

  // Юля takes December's free days: exactly those days change, January keeps every quota, a second resync moves nothing.
  const withYulia = parsePlanSettings({ ...norms, months: { '2026-12': { ...dec, 'Юля': 8 } }, freeDaysTo: { '2026-12': 'Юля' } });
  assert.equal(parsePlanSettings({ ...norms, freeDaysTo: { '2026-12': 'Кто-то' } }), null);
  const waiting = [reel('y12', 'Юля', 'editing', '2027-01-01'), reel('y13', 'Юля', 'editing', '2027-01-06'), reel('k2', 'Марк', 'approved', '2027-01-04'), reel('l1', 'Лиза', 'planned', '2026-12-25')];
  const before = publishPlan([...out, ...waiting], '2026-12-23', norms, 70), after = publishPlan([...out, ...waiting], '2026-12-23', withYulia, 70);
  const december = p => p.filter(s => s.date < '2027').map(s => s.member);
  assert.deepEqual(december(after), december(before).map(m => m === VACANT ? 'Юля' : m));
  assert.deepEqual(['y12', 'y13'].map(id => after.find(s => s.itemId === id).date), after.filter(s => s.member === 'Юля').slice(0, 2).map(s => s.date));
  for (const [m, n] of Object.entries({ 'Юля': 6, 'Лиза': 10, 'Марк': 5, 'Андрей': 6, 'Александр': 4 })) assert.equal(after.filter(s => s.date.startsWith('2027-01') && s.member === m).length, n, m);
  for (let k = 1; k < after.length; k++) assert.notEqual(after[k].member, after[k - 1].member, after[k].date);
  const day = new Map(after.filter(s => s.itemId).map(s => [s.itemId, s.date]));
  assert.deepEqual(resyncChanges([...out, ...waiting.map(i => ({ ...i, plannedPublishDate: day.get(i.id) }))], '2026-12-23', withYulia), []);
  // «Участники» count the calendar's own days: paused Марк and Лада keep what went out, every month adds up to its days.
  assert.deepEqual(calendarCounts([...out, ...waiting], '2026-12', '2026-12-23', withYulia), { 'Марк': 3, 'Юля': 8, 'Лиза': 10, 'Александр': 4, 'Лада': 2, 'Андрей': 4 });
  assert.deepEqual(calendarCounts([...out, ...waiting], '2027-01', '2026-12-23', withYulia), { 'Андрей': 6, 'Лиза': 10, 'Марк': 5, 'Александр': 4, 'Юля': 6 });
  assert.equal(calendarCounts([...out, ...waiting], '2026-12', '2026-12-23', norms)[VACANT], 4);
  // The next day, with the 23rd published, the rest of the plan is the same.
  const next = [...out, ...waiting.map(i => i.id === 'y12' ? { ...i, productionStatus: 'published', publishedAt: '2026-12-23' } : { ...i, plannedPublishDate: day.get(i.id) })];
  assert.deepEqual(december(publishPlan(next, '2026-12-24', withYulia, 69)), december(after).slice(1));
}

// 26 Dec 2026 (Данил: «сегодня Андрей, завтра Юля, 29 Андрея поставить, Юлю 31 оставить»): days given to an actor by hand.
{
  const base = parsePlanSettings({ reelsPerMonth: 30, youtubePerMonth: 2, yuliaIntervalDays: 5, members: { 'Юля': 6, 'Лиза': 10, 'Марк': 4, 'Андрей': 6, 'Лада': 0, 'Александр': 4 },
    months: { '2026-12': { 'Юля': 8, 'Лиза': 10, 'Марк': 0, 'Андрей': 4, 'Лада': 0, 'Александр': 4 } }, freeDaysTo: { '2026-12': 'Юля' } });
  const fixedDays = { '2026-12-27': 'Юля', '2026-12-29': 'Андрей', '2026-12-31': 'Юля' };
  const plan = parsePlanSettings({ ...base, months: { '2026-12': { ...base.months['2026-12'], 'Юля': 7, 'Андрей': 5 } }, fixedDays });
  assert.deepEqual(plan.fixedDays, fixedDays, 'fixed days survive a save');
  assert.equal(parsePlanSettings({ ...base, fixedDays: { '2026-12-32': 'Юля' } }), null);
  assert.equal(parsePlanSettings({ ...base, fixedDays: { '2026-12-29': 'Кто-то' } }), null);
  const names = ['Марк', 'Юля', 'Лиза', 'Александр', 'Лада', 'Лиза', 'Юля', 'Марк', 'Лиза', 'Андрей', 'Марк', 'Юля', 'Лиза', 'Александр', 'Лада', 'Лиза', 'Юля', 'Андрей', 'Лиза', 'Александр', 'Андрей', 'Лиза', 'Юля', 'Александр', 'Лиза'];
  const out = names.map((m, k) => reel('d' + k, m, 'published', null, '2026-12-' + String(k + 1).padStart(2, '0')));
  const waiting = [['y13', 'Юля', '2026-12-26'], ['a1', 'Андрей', '2026-12-27'], ['l1', 'Лиза', '2026-12-28'], ['l2', 'Лиза', '2026-12-30'], ['a2', 'Андрей', '2027-01-01'], ['k1', 'Марк', '2027-01-03'], ['a3', 'Андрей', '2027-01-07']]
    .map(([id, m, date]) => reel(id, m, 'editing', date));
  const who = p => p.map(s => s.member), december = p => who(p.filter(s => s.date < '2027')), january = p => who(p.filter(s => s.date.startsWith('2027-01')));
  const before = publishPlan([...out, ...waiting], '2026-12-26', base, 70);
  assert.deepEqual(december(before), ['Юля', 'Андрей', 'Лиза', 'Юля', 'Лиза', 'Юля']);
  // Андрей's video went out on the 26th instead of Юля's.
  const facts = [...out, ...waiting.map(i => i.id === 'a1' ? { ...i, productionStatus: 'published', publishedAt: '2026-12-26' } : i)];
  const after = publishPlan(facts, '2026-12-26', plan, 70), dayOf = id => after.find(s => s.itemId === id)?.date;
  assert.deepEqual(december(after), ['Андрей', 'Юля', 'Лиза', 'Андрей', 'Лиза', 'Юля']);
  assert.deepEqual(january(after), january(before), 'January keeps its actors');
  assert.deepEqual(['y13', 'a2', 'l2', 'a3'].map(dayOf), ['2026-12-27', '2026-12-29', '2026-12-30', '2027-01-01'], 'videos follow their actors');
  assert.deepEqual(calendarCounts(facts, '2026-12', '2026-12-26', plan), { 'Марк': 3, 'Юля': 7, 'Лиза': 10, 'Александр': 4, 'Лада': 2, 'Андрей': 5 });
  // Stored dates are the plan itself, and every next day leaves the rest as it was.
  let items = facts.map(i => dayOf(i.id) && i.id !== 'a1' ? { ...i, plannedPublishDate: dayOf(i.id) } : i);
  assert.deepEqual(resyncChanges(items, '2026-12-26', plan), []);
  const heldDays = {};
  after.slice(1, 12).forEach(({ date }, k) => {
    const gone = after[k];
    if (gone.itemId) items = items.map(i => i.id === gone.itemId ? { ...i, productionStatus: 'published', publishedAt: gone.date } : i); else heldDays[gone.date] = gone.member;
    assert.deepEqual(who(publishPlan(items, date, { ...plan, heldDays }, 40)), who(after.slice(k + 1, k + 41)), date);
  });
  // Another video that came out on such a day wins, and a day given away today sends the video prepared for it back to its queue.
  assert.equal(publishPlan([...items, reel('x', 'Лиза', 'published', null, '2027-01-08')], '2027-01-08', { ...plan, fixedDays: { '2027-01-08': 'Юля' } }, 3)[0].member, 'Лиза');
  const given = publishPlan([...out, ...waiting], '2026-12-26', { ...base, fixedDays: { '2026-12-26': 'Андрей' } }, 70);
  assert.deepEqual(given.slice(0, 2).map(s => s.itemId), ['a1', 'y13']);
  // An actor without a monthly target can be given a day; their other videos wait until after it, also on the next resync.
  const lada = [...facts, reel('b1', 'Лада', 'approved', null), reel('b2', 'Лада', 'editing', null)], ladaPlan = { ...plan, fixedDays: { ...fixedDays, '2027-01-08': 'Лада' } };
  const dates = new Map(publishPlan(lada, '2026-12-26', ladaPlan, 120).filter(s => s.itemId).map(s => [s.itemId, s.date]));
  assert.equal(dates.get('b1'), '2027-01-08'); assert.ok(dates.get('b2') >= '2027-01-11', dates.get('b2'));
  assert.deepEqual(resyncChanges(lada.map(i => i.productionStatus === 'published' ? i : { ...i, plannedPublishDate: dates.get(i.id) }), '2026-12-26', ladaPlan), []);
}

// 1 Jan 2027 (Данил: «Деда Мороза переместим на 5 число, просто поменяй местами … главное Андрей»): Reels put on a day by hand.
{
  const id = k => '00000000-0000-4000-8000-' + String(k).padStart(12, '0');
  const [sold, gta, own, sierra, frost, villa, other] = [1, 2, 3, 4, 5, 6, 7].map(id);
  const base = parsePlanSettings({ reelsPerMonth: 30, youtubePerMonth: 2, yuliaIntervalDays: 5, members: { 'Юля': 0, 'Лиза': 10, 'Марк': 8, 'Андрей': 9, 'Лада': 0, 'Александр': 4 } });
  const out = ['Лиза', 'Андрей', 'Юля', 'Лиза', 'Андрей', 'Марк', 'Лиза'].map((m, k) => reel('d' + k, m, 'published', null, '2026-12-' + (25 + k)));
  const fresh = [...out, ...[[sold, 'approved'], [gta, 'approved'], [own, 'editing'], [sierra, 'editing'], [frost, 'shot'], [villa, 'shot']].map(([i, st], k) => ({ ...reel(i, 'Андрей', st, null), createdAt: `2026-12-1${k}T00:00:00Z` })), reel(other, 'Марк', 'editing', null)];
  const who = p => p.map(s => s.member), day = p => new Map(p.filter(s => s.itemId).map(s => [s.itemId, s.date]));
  const dated = (items, days) => items.map(i => days.has(i.id) ? { ...i, plannedPublishDate: days.get(i.id) } : i);
  const t = '2027-01-01', before = publishPlan(fresh, t, base), was = day(before), items = dated(fresh, was);
  assert.deepEqual([sold, gta, own, sierra, frost, villa].map(i => was.get(i)), before.filter(s => s.member === 'Андрей').slice(0, 6).map(s => s.date), 'by readiness');
  assert.equal(was.get(sold), t);

  // The swap: two Reels change places, nobody else moves and every day keeps its actor.
  const fixedReels = { [was.get(gta)]: frost, [was.get(frost)]: gta }, plan = parsePlanSettings({ ...base, fixedReels });
  assert.deepEqual(plan.fixedReels, fixedReels, 'survives a save');
  const after = publishPlan(items, t, plan), now = day(after);
  assert.deepEqual(who(after), who(before));
  assert.deepEqual([...now].sort(), [...was].map(([i, d]) => [i, i === gta ? was.get(frost) : i === frost ? was.get(gta) : d]).sort());
  // Stored dates are the plan itself, and every next day leaves the rest as it was, past the last of these days.
  let left = dated(items, now);
  assert.deepEqual(resyncChanges(left, t, plan), []);
  const heldDays = {};
  after.slice(1, 25).forEach(({ date }, k) => {
    const gone = after[k];
    if (gone.itemId) left = left.map(i => i.id === gone.itemId ? { ...i, productionStatus: 'published', publishedAt: gone.date } : i); else heldDays[gone.date] = gone.member;
    assert.deepEqual(publishPlan(left, date, { ...plan, heldDays }, 60), after.slice(k + 1, k + 61), date);
  });
  assert.ok(left.every(i => i.productionStatus === 'published'));

  // «Сегодня другой»: today stays Андрей's, the video dated today takes his next day; moved to a later day, it leaves today to the next one.
  const swapped = day(publishPlan(items, t, { ...base, fixedReels: { [t]: frost } }));
  assert.deepEqual([frost, sold, gta].map(i => swapped.get(i)), [t, was.get(gta), was.get(own)]);
  const later = publishPlan(items, t, { ...base, fixedReels: { [was.get(frost)]: sold } });
  assert.deepEqual([later[0].itemId, day(later).get(sold)], [gta, was.get(frost)]);
  assert.deepEqual(who(later), who(before));
  // Somebody else's day stays theirs: the video is not out before it and goes first on its actor's next day.
  const marks = was.get(other), lost = publishPlan(items, t, { ...base, fixedReels: { [marks]: gta } });
  assert.deepEqual(who(lost), who(before)); assert.equal(day(lost).get(other), marks);
  assert.equal(day(lost).get(gta), before.find(s => s.member === 'Андрей' && s.date > marks).date);
  // Already out, cancelled or unknown: the day goes to the actor's next video.
  for (const gone of [items.map(i => i.id === frost ? { ...i, productionStatus: 'cancelled' } : i), items.filter(i => i.id !== frost)])
    assert.equal(publishPlan(gone, t, { ...base, fixedReels: { [was.get(gta)]: frost } }).find(s => s.date === was.get(gta)).itemId, gta);
  // An actor without a monthly target: on the day given to them together with `fixedDays`, otherwise not before it.
  const lada = [...items, reel('b1', 'Лада', 'approved', null), reel('b2', 'Лада', 'editing', null)], on = '2027-01-22';
  const given = day(publishPlan(lada, t, { ...base, fixedDays: { [on]: 'Лада' }, fixedReels: { [on]: 'b2' } }));
  assert.equal(given.get('b2'), on); assert.ok(given.get('b1') > on);
  const free = day(publishPlan(lada, t, { ...base, fixedReels: { [on]: 'b1' } }));
  assert.ok(free.get('b1') >= on && free.get('b2') < on, [free.get('b1'), free.get('b2')].join());
  for (const bad of [{ '2027-01-32': frost }, { [t]: 'Дед Мороз' }, { [t]: frost, '2027-01-05': frost }, 'x', null]) assert.equal(parsePlanSettings({ ...base, fixedReels: bad }), null);
}

// Which overdue Reels are marked «Выложено» by themselves.
{
  const at = (iso) => iso + 'T05:00:00.000Z'; // noon in Phuket
  const item = (id, status, planned, extra = {}) => ({ ...reel(id, 'Лиза', status, planned), updatedAt: at('2026-12-01'), createdAt: at('2026-12-01'), ...extra });
  const items = [
    item('pub', 'published', '2026-12-14', { publishedAt: '2026-12-14' }),
    item('due', 'approved', '2026-12-15'),
    item('edit', 'editing', '2026-12-12'),
    item('fb', 'awaiting_feedback', '2026-12-07'),
    item('shot', 'shot', '2026-12-06'),
    item('script', 'planned', '2026-12-13'),                                   // «Сценарий» stays on its day too (26 Dec 2026)
    item('busy', 'approved', '2026-12-14'),                                    // 14 Dec already has a published Reels
    item('new', 'approved', '2026-12-11', { createdAt: '2026-12-11T17:00:00.000Z' }), // created at 00:00 on 12 Dec (Phuket), after its day
    item('late', 'approved', '2026-12-10', { createdAt: '2026-12-10T16:59:00.000Z', updatedAt: at('2026-12-14') }), // created 23:59 on its own day, edited later: still marked
    item('a09', 'editing', '2026-12-09'), item('b09', 'approved', '2026-12-09'),       // two on one day: the more ready one
    item('today', 'approved', '2026-12-16'),                                   // its day is not over yet
    item('none', 'approved', null),
    item('gone', 'cancelled', '2026-12-08'), item('pause', 'paused', '2026-12-05'),
    { ...item('yt', 'editing', '2026-12-04'), type: 'youtube' },
  ];
  assert.deepEqual(overdueToPublish(items, '2026-12-16').map(i => i.id), ['shot', 'fb', 'b09', 'late', 'edit', 'script', 'due']);
  assert.deepEqual(overdueToPublish(items, '2026-12-15').map(i => i.id), ['shot', 'fb', 'b09', 'late', 'edit', 'script'], 'the day itself is not over');
  assert.equal(overdueToPublish(items.filter(i => i.id !== 'pub'), '2026-12-16').some(i => i.id === 'busy'), true, 'a free day is marked');
}
console.log('publish-plan: ok');
