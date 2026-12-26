// A Reels whose publish day went by without «Выложено» is marked published on that day (Данил, 15 Dec 2026), on a real
// local D1 (Miniflare): history and audit are written, the rest of the schedule does not move, two page loads at once mark
// it once, and «Выложено» taken back is not marked again. Dates are relative to today in Phuket.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const stub = fileURLToPath(new URL('./stubs/cloudflare-workers.mjs', import.meta.url));
const cfAlias = { name: 'cf', setup(b) { b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: stub })); } };
async function load(entry) {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', plugins: [cfAlias] });
  const f = new URL(`../node_modules/.cache/auto_${entry.replaceAll('/', '_')}.mjs`, import.meta.url);
  mkdirSync(new URL('.', f), { recursive: true }); writeFileSync(f, out.outputFiles[0].text);
  return import(f.href + '?' + Date.now());
}

const mf = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("") } }', d1Databases: ['DB'] });
const d1 = await mf.getD1Database('DB');
for (const f of readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort()) {
  for (const stmt of readFileSync('drizzle/' + f, 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await d1.prepare(stmt).run();
}
globalThis.__TEST_ENV__ = { DB: d1 };
const R = await load('lib/resync.ts');
const W = await load('lib/content-writes.ts');
const P = await load('lib/publish-plan.ts');
const { DEFAULT_PLAN } = await load('lib/plan-settings.ts');

const DAY = 864e5;
const today = R.bangkokToday();
const day = k => new Date(Date.parse(today + 'T00:00:00Z') + k * DAY).toISOString().slice(0, 10);
const noon = k => day(k) + 'T05:00:00.000Z'; // 12:00 in Phuket
const all = async () => (await d1.prepare('SELECT * FROM content_items').all()).results;
const one = async (q, ...b) => d1.prepare(q).bind(...b).first();
const count = async (q, ...b) => (await one(q, ...b)).n;
const insert = (id, member, status, planned, published = null) => d1.prepare(`INSERT INTO content_items (id, type, title, description, primary_member, shoot_id, places,
  planned_publish_date, published_at, production_status, drive_url, created_at, created_by, updated_at, updated_by, revision)
  VALUES (?, 'reel', ?, '', ?, NULL, '', ?, ?, ?, '', ?, 'T', ?, 'T', 1)`).bind(id, 'Ролик ' + id, member, planned, published, status, noon(-12), noon(-12)).run();
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// Published facts for the last 10 days, then Лада's video of yesterday (prepared the day before) and the queue.
const facts = ['Лиза', 'Марк', 'Юля', 'Андрей', 'Лиза', 'Марк', 'Юля', 'Лиза', 'Андрей', 'Юля'];
for (const [k, m] of facts.entries()) await insert(uuid(k + 1), m, 'published', day(k - 11), day(k - 11));
const X = uuid(50);
await insert(X, 'Лада', 'planned', day(-1)); // still at «Сценарий», like the video of 25 Dec 2026
await d1.prepare('UPDATE content_items SET updated_at = ? WHERE id = ?').bind(noon(-2), X).run();
const queue = [['Лиза', 'approved'], ['Марк', 'editing'], ['Юля', 'editing'], ['Андрей', 'editing'], ['Лиза', 'editing'], ['Марк', 'approved'], ['Юля', 'editing'], ['Лиза', 'editing']];
for (const [k, [m, st]] of queue.entries()) await insert(uuid(60 + k), m, st, day(k));

// Yesterday's resync stored the plan (Лада's video stays on its day).
await R.resyncPublishDates('T', day(-1));
let rows = await all();
assert.equal(rows.find(r => r.id === X).planned_publish_date, day(-1));
const future = rs => rs.filter(r => r.production_status !== 'published').map(r => [r.id, r.planned_publish_date]).sort();
const stored = future(rows);
const asItems = rs => rs.map(r => ({ id: r.id, revision: r.revision, type: r.type, primaryMember: r.primary_member, productionStatus: r.production_status,
  plannedPublishDate: r.planned_publish_date, publishedAt: r.published_at, createdAt: r.created_at, updatedAt: r.updated_at }));
// Without the mark, today's plan would move the queue (the old behaviour this fixes).
assert.ok(P.resyncChanges(asItems(rows), today, DEFAULT_PLAN).length > 0, 'a forgotten mark re-dates the queue');

// Today two page loads arrive at once: the item is marked once, on its own day, by «Автоматически», with history and audit.
const [a, b] = await Promise.all([R.catchUpSchedule(rowsForApi(rows), today), R.catchUpSchedule(rowsForApi(rows), today)]);
const x = await one('SELECT * FROM content_items WHERE id = ?', X);
assert.deepEqual([x.production_status, x.published_at, x.revision, x.updated_by], ['published', day(-1), 2, 'Автоматически']);
assert.equal(await count("SELECT count(*) n FROM status_events WHERE content_id = ? AND to_status = 'published'", X), 1, 'marked once');
const ev = await one("SELECT * FROM status_events WHERE content_id = ? AND to_status = 'published'", X);
assert.deepEqual([ev.from_status, ev.actor, ev.comment], ['planned', 'Автоматически', 'Дата публикации прошла']);
assert.equal(await count("SELECT count(*) n FROM audit_events WHERE entity_id = ? AND action = 'status'", X), 1);
for (const got of [a, b]) assert.equal(got.find(r => r.id === X).productionStatus, 'published', 'the page gets the marked list');
rows = await all();
assert.deepEqual(future(rows), stored.filter(([id]) => id !== X), 'every other video keeps its day');
assert.equal(P.hasPastDates(asItems(rows), today), false);

// Nothing left to do: a later load writes nothing.
const events = await count('SELECT count(*) n FROM audit_events');
await R.catchUpSchedule(rowsForApi(rows), today);
assert.equal(await count('SELECT count(*) n FROM audit_events'), events, 'idle load writes nothing');

// «Выложено» taken back today (it did not go out): it is not marked again and gets a new day from the schedule.
assert.equal(await W.applyStatusChange(d1, { id: X, revision: 2, from: 'published', to: 'approved', publishedAt: null, comment: '', actor: 'T', previousPublishedAt: day(-1) }), true);
assert.equal((await one('SELECT planned_publish_date d FROM content_items WHERE id = ?', X)).d, null, 'the past day is dropped');
await R.resyncPublishDates('T', today);
await R.catchUpSchedule(rowsForApi(await all()), today);
const back = await one('SELECT * FROM content_items WHERE id = ?', X);
assert.equal(back.production_status, 'approved', 'not marked again');
assert.ok(back.planned_publish_date >= today, 'back in the queue with a new day: ' + back.planned_publish_date);
assert.equal(await count("SELECT count(*) n FROM status_events WHERE content_id = ? AND to_status = 'published'", X), 1);

// A day with only a name on it: when it ends it stays with that actor, and the end of a day (also over a month end, also when
// nobody opened the site for days) never re-dates a video that is still ahead.
const slots = async () => JSON.parse((await one("SELECT value FROM app_settings WHERE key = 'day_slots'")).value);
const planNow = await slots();
assert.equal(planNow.asOf, today);
const openNow = future(await all());
const busy = new Set(openNow.map(([, d]) => d));
const names = Object.entries(planNow.days).filter(([d]) => d < day(45) && !busy.has(d));
assert.ok(names.length > 20, 'most days ahead have only a name');
for (const k of [1, 2, 3, 9, 10, 31, 45]) { // jumps = nobody opened the site in between
  await R.catchUpSchedule(rowsForApi(await all()), day(k));
  const left = openNow.filter(([, d]) => d >= day(k));
  assert.deepEqual(future(await all()), left, 'dates ahead did not move by day +' + k);
}
const rolled = await slots();
for (const [d, m] of names) assert.equal(rolled.held[d], m, d + ' keeps its name');
const filled = new Set([...Object.keys(rolled.held), ...(await all()).map(r => r.published_at).filter(Boolean)]);
for (let k = 0; k < 45; k++) assert.ok(filled.has(day(k)), 'no blank day: ' + day(k));
const writes = await one("SELECT revision r FROM app_settings WHERE key = 'day_slots'");
await R.catchUpSchedule(rowsForApi(await all()), day(45));
assert.deepEqual(await one("SELECT revision r FROM app_settings WHERE key = 'day_slots'"), writes, 'idle load writes nothing');

// Adding and cancelling a video moves only the same actor's videos.
const before = future(await all());
const plus = uuid(90);
await insert(plus, 'Лиза', 'editing', null);
const who = new Map((await all()).map(r => [r.id, r.primary_member]));
await R.resyncPublishDates('T', day(45));
for (const [id, d] of future(await all())) if (who.get(id) !== 'Лиза') assert.equal(d, before.find(([x]) => x === id)?.[1]);
await d1.prepare('UPDATE content_items SET production_status = ? WHERE id = ?').bind('cancelled', plus).run();
await R.resyncPublishDates('T', day(45));
assert.deepEqual(future(await all()).filter(([id]) => id !== plus), before, 'cancelling the added video restores the days');

await mf.dispose();
console.log('auto-publish: ok (marked once on its day with history; later days unchanged; idle loads write nothing; a taken-back mark stays taken back; days with only a name stay and never shift the rest)');

/** Rows as GET /api/content reads them through drizzle (camelCase). */
function rowsForApi(rs) {
  return rs.map(r => ({ id: r.id, type: r.type, title: r.title, description: r.description, primaryMember: r.primary_member, shootId: r.shoot_id, places: r.places,
    plannedPublishDate: r.planned_publish_date, publishedAt: r.published_at, productionStatus: r.production_status, driveUrl: r.drive_url, responsible: r.responsible,
    createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at, updatedBy: r.updated_by, revision: r.revision }));
}
