// Subscription of a personal calendar to every shoot: the ICS feed, its secret address, the feed route and the editor API.
// Runs without a server or database: the routes are bundled with small in-memory stand-ins for D1, access and settings.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const load = async (entry, plugins = []) => {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'neutral', format: 'esm', target: 'es2022', mainFields: ['module', 'main'], plugins });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
};
const unfold = value => value.replace(/\r\n[ \t]/g, '');

/* ── Feed content ── */
const { shootsFeedCalendar, eventCalendar } = await load('lib/event-calendar.ts');
const now = new Date('2026-12-14T03:00:00Z'); // 10:00 in Bangkok
const shoot = (o) => ({
  id: '11111111-1111-4111-8111-000000000001', title: 'Съёмка', date: '2026-12-15', time: '10:00', duration: 300, format: 'Reels',
  status: 'Запланировано', project: '', location: '', participants: ['Марк'], notes: '', preparation: '', revision: 1, ...o,
});
const rows = [
  shoot({ id: '11111111-1111-4111-8111-000000000003', title: 'Позже', date: '2026-12-20', time: '09:30', duration: 90, participants: ['Юля', 'Андрей'], location: JSON.stringify(['Пляж, южный вход']), revision: 4 }),
  shoot({ id: '11111111-1111-4111-8111-000000000001', title: '5 Рилс с Марком' }),
  shoot({ id: '11111111-1111-4111-8111-000000000002', title: 'Прошла', date: '2026-12-09', status: 'Снято' }),
  shoot({ id: '11111111-1111-4111-8111-000000000004', title: 'Отменена', status: 'Отменено' }),
  shoot({ id: '11111111-1111-4111-8111-000000000005', title: 'Без даты', status: 'Перенесено' }),
  shoot({ id: '11111111-1111-4111-8111-000000000006', title: 'Сломанная', date: '2026-02-30' }),
  shoot({ id: '11111111-1111-4111-8111-000000000007', title: 'Текст\r\nATTENDEE:mallory@example.com', notes: 'Строка\nEND:VEVENT\nBEGIN:VEVENT', date: '2026-12-16' }),
];
const linkOf = id => `https://gost-home.example/events/${id}`;
const feed = shootsFeedCalendar(rows, linkOf, now);
const text = unfold(feed);
assert.ok(feed.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && feed.endsWith('END:VCALENDAR\r\n'));
assert.ok(!feed.replace(/\r\n/g, '').includes('\n'), 'CRLF line endings only');
for (const line of feed.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, 'folded to 75 octets');
assert.ok(text.includes('X-WR-CALNAME:Gost Home · Съёмки\r\n'), 'calendar has a readable name (Google shows it instead of the address)');
assert.ok(text.includes('X-WR-TIMEZONE:Asia/Bangkok\r\n') && text.includes('REFRESH-INTERVAL;VALUE=DURATION:PT15M\r\n'));
assert.ok(!text.includes('METHOD:'), 'a subscription, not an invitation');
const uids = [...text.matchAll(/^UID:(.*)@gost-home-calendar\r?$/gm)].map(m => m[1].slice(-1));
assert.deepEqual(uids, ['2', '1', '7', '3'], 'sorted by date and time; cancelled, postponed and broken shoots left out');
assert.equal((text.match(/^BEGIN:VEVENT\r?$/gm) || []).length, 4, 'user text cannot add events');
assert.ok(!/\r\nATTENDEE:/.test(text), 'user text cannot add properties');
assert.ok(text.includes('DTSTART:20261215T030000Z\r\nDTEND:20261215T080000Z\r\n'), '10:00–15:00 in Bangkok');
assert.ok(text.includes('DTSTART:20261220T023000Z\r\nDTEND:20261220T040000Z\r\n'));
assert.ok(text.includes('SEQUENCE:4\r\n'), 'a moved shoot keeps its UID and gets a newer SEQUENCE');
assert.ok(text.includes('Участники: Юля\\, Андрей') && text.includes('Локации: Пляж\\, южный вход'));
assert.ok(text.includes('Актуальные детали: https://gost-home.example/events/11111111-1111-4111-8111-000000000001'));
assert.equal((text.match(/^BEGIN:VALARM\r?$/gm) || []).length, 3, 'reminders only for upcoming shoots, none for the shot one');
assert.ok(!text.includes('STATUS:CANCELLED'));
assert.ok(!/^(?:LOCATION|URL|GEO|ATTENDEE|ORGANIZER)[;:]/m.test(text));
const empty = shootsFeedCalendar([], linkOf, now);
assert.ok(empty.includes('X-WR-CALNAME') && !empty.includes('BEGIN:VEVENT') && empty.endsWith('END:VCALENDAR\r\n'), 'no shoots: a valid empty calendar');
// The one-event import is unchanged by the shared event builder.
const single = unfold(eventCalendar(rows[1], linkOf(rows[1].id), now));
assert.ok(single.includes('METHOD:PUBLISH') && single.includes('UID:11111111-1111-4111-8111-000000000001@gost-home-calendar') && single.includes('TRIGGER:-P1D'));

/* ── Secret address ── */
const F = await load('lib/shoots-feed.ts');
const secret = 's'.repeat(48);
const t1 = await F.feedToken(secret, 1), t2 = await F.feedToken(secret, 2);
assert.match(t1, /^[A-Za-z0-9_-]{43}$/);
assert.equal(t1, await F.feedToken(secret, 1), 'stable: the calendar keeps working');
assert.notEqual(t1, t2, '«Сменить ссылку» gives a new address');
assert.notEqual(t1, await F.feedToken('x'.repeat(48), 1), 'depends on the server secret');
assert.equal(await F.feedTokenMatches(secret, 1, t1), true);
assert.equal(await F.feedTokenMatches(secret, 2, t1), false, 'the old address stops working');
for (const bad of ['', 'x', t1.slice(1), t1 + 'A', '../' + t1.slice(3), t1.replace(/.$/, c => (c === 'A' ? 'B' : 'A'))]) assert.equal(await F.feedTokenMatches(secret, 1, bad), false, bad);
assert.equal(F.feedGeneration(null), 1);
assert.equal(F.feedGeneration('{"generation":3}'), 3);
for (const bad of ['', 'not json', 'null', '{"generation":0}', '{"generation":"2"}', '{"generation":1.5}', '[]']) assert.equal(F.feedGeneration(bad), 1, bad);
const links = F.feedLinks('https://gost-home.example', t1);
assert.equal(links.https, `https://gost-home.example/feed/${t1}/shoots.ics`);
assert.equal(links.webcal, `webcal://gost-home.example/feed/${t1}/shoots.ics`);
assert.equal(links.google, `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(links.webcal)}`);
assert.throws(() => F.feedLinks('http://gost-home.example', t1), /https/);

/* ── Routes with in-memory stand-ins ── */
const state = { secret, settings: null, rows, failDb: false, editor: 'Данил', saves: [], stale: false };
globalThis.__FEED_TEST__ = state;
const stubs = {
  name: 'feed-stubs',
  setup(b) {
    b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: 'drizzle-orm', namespace: 'stub' }));
    b.onLoad({ filter: /^drizzle-orm$/, namespace: 'stub' }, () => ({ contents: 'export const eq = (column, value) => ({ column, value });', loader: 'js' }));
    b.onLoad({ filter: /[/\\]db[/\\]schema\.ts$/ }, () => ({ contents: "export const appSettings = { name: 'app_settings', key: 'key' }; export const shoots = { name: 'shoots' };", loader: 'js' }));
    b.onLoad({ filter: /[/\\]db[/\\]index\.ts$/ }, () => ({
      contents: `const s = () => globalThis.__FEED_TEST__;
        export function getDb() {
          if (s().failDb) throw new Error('database unavailable');
          return { select: () => ({ from: table => {
            if (table.name === 'shoots') return Promise.resolve(s().rows);
            return { where: () => ({ limit: () => Promise.resolve(s().settings ? [s().settings] : []) }) };
          } }) };
        }
        export const getD1 = () => ({});`,
      loader: 'js',
    }));
    b.onLoad({ filter: /[/\\]lib[/\\]auth-mode\.ts$/ }, () => ({ contents: 'export const sessionSecret = () => globalThis.__FEED_TEST__.secret;', loader: 'js' }));
    b.onLoad({ filter: /[/\\]lib[/\\]actor\.ts$/ }, () => ({
      contents: `export const currentEditor = async () => globalThis.__FEED_TEST__.editor;
        export const sameOrigin = req => !req.headers.get('origin') || req.headers.get('origin') === new URL(req.url).origin;
        export const forbidden = () => Response.json({ error: 'Недостаточно прав для этого действия' }, { status: 403 });`,
      loader: 'js',
    }));
    b.onLoad({ filter: /[/\\]lib[/\\]content-writes\.ts$/ }, () => ({
      contents: `export async function applySettingsSave(db, args) {
          const s = globalThis.__FEED_TEST__; s.saves.push(args);
          if (s.stale) return false;
          s.settings = { key: args.key, value: args.value, revision: args.revision + 1 };
          return true;
        }`,
      loader: 'js',
    }));
  },
};
const feedRoute = await load('app/feed/[token]/shoots.ics/route.ts', [stubs]);
const get = token => feedRoute.GET(new Request(`https://gost-home.example/feed/${token}/shoots.ics`), { params: Promise.resolve({ token }) });
let res = await get(t1);
assert.equal(res.status, 200);
assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
assert.equal(res.headers.get('cache-control'), 'no-store');
assert.equal(res.headers.get('content-disposition'), null, 'served for subscription, not as a download');
const served = unfold(await res.text());
assert.equal((served.match(/^BEGIN:VEVENT\r?$/gm) || []).length, 4);
assert.ok(served.includes('Актуальные детали: https://gost-home.example/events/11111111-1111-4111-8111-000000000003'), 'links point to this site');
for (const token of ['x', t2, t1.slice(0, 42) + '.']) assert.equal((await get(token)).status, 404, 'wrong token: not found');
state.settings = { key: 'shoots_feed', value: '{"generation":2}', revision: 1 };
assert.equal((await get(t1)).status, 404, 'old address after «Сменить ссылку»');
assert.equal((await get(t2)).status, 200);
state.secret = 'short';
assert.equal((await get(t2)).status, 404, 'no usable server secret: no feed');
state.secret = secret; state.failDb = true;
res = await get(t2);
assert.equal(res.status, 503); assert.ok(!res.headers.get('content-type')?.startsWith('text/calendar'));
state.failDb = false; state.settings = null;

const api = await load('app/api/calendar-feed/route.ts', [stubs]);
const req = (method, body, headers = {}) => new Request('https://gost-home.example/api/calendar-feed', { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
let r = await api.GET(req('GET'));
assert.equal(r.status, 200);
assert.deepEqual((await r.json()).links, F.feedLinks('https://gost-home.example', t1), 'editor gets the current links');
state.editor = null;
assert.equal((await api.GET(req('GET'))).status, 403, 'only editors get the address');
assert.equal((await api.POST(req('POST', { action: 'reset' }))).status, 403);
state.editor = 'Данил';
assert.equal((await api.POST(req('POST', { action: 'reset' }, { origin: 'https://evil.example' }))).status, 403, 'cross-site reset refused');
assert.equal((await api.POST(req('POST', { action: 'other' }))).status, 400);
assert.equal((await api.POST(req('POST', null))).status, 400);
r = await api.POST(req('POST', { action: 'reset' }));
assert.equal(r.status, 200);
assert.equal((await r.json()).links.https, `https://gost-home.example/feed/${t2}/shoots.ics`, 'reset moves to generation 2');
assert.deepEqual(state.saves.at(-1), { key: 'shoots_feed', value: '{"generation":2}', revision: 0, actor: 'Данил', before: null }, 'saved with revision check and audit; no secret stored');
assert.equal((await get(t1)).status, 404, 'old address is dead right after the reset');
assert.equal((await get(t2)).status, 200);
state.stale = true;
assert.equal((await api.POST(req('POST', { action: 'reset' }))).status, 409, 'two resets at once: the second is refused');
state.stale = false; state.secret = undefined;
assert.equal((await api.GET(req('GET'))).status, 503, 'no server secret: honest «недоступно»');

console.log('PASS: all-shoots feed (order, cancelled/postponed/broken left out, Bangkok times, reminders, escaping, folding, empty), secret address (stable, per generation, constant-time check), Google/Apple links, feed route (200/404/503, no download), editor API (403, origin, 400, reset with revision, 409, 503)');
