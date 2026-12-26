// Which video really came out on each day (lib/instagram-match.ts, lib/instagram-days.ts), pure rules on short real cases.
// Every case is run twice: the second run, on what the first one stored, must change nothing.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = async f => {
  const out = await build({ entryPoints: [f], bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022' });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};
const M = await bundle('lib/instagram-match.ts');
const { arrange } = await bundle('lib/instagram-days.ts');

// ---- Words -------------------------------------------------------------------------------------------------------
const same = (a, b) => assert.equal(M.stem(a), M.stem(b), `${a} = ${b}`);
same('Акара', 'AKARA'); same('Ботаника', 'Botanica'); same('Пхукете', 'Phuket'); same('Хармони', 'Harmony'); same('харн', 'Harn'); same('Кловер', 'Clover');
assert.deepEqual(['Часть 12 - Юля', '12-я серия. И вот', 'Серия №9', '3 спальни', '20 минут'].map(M.episodeOf), [12, 12, 9, null, null]);
const clue = (title, caption, places = []) => M.compare({ title, places }, M.readOpening(caption));
assert.ok(M.isClear(clue('Почему многие выбирают пляж най харн', 'Этот пляж на Пхукете мы любим больше всего 🤍 Най Харн, небольшая бухта на юге острова'), true));
assert.ok(M.isClear(clue('Вилла Акара, интервью с Ольгой, часть 2', 'Проект AKARA: из 21 виллы купили уже 7'), true));
assert.ok(M.isClear(clue('Часть 12 - Юля', '12-я серия. Мы наконец добрались до подарка для жены'), true));
assert.ok(!M.isClear(clue('Комплекс с кинотеатром', 'Просторная вилла с видами на море: свой кинотеатр и бассейн'), true), 'one ordinary word proves nothing');
assert.ok(!M.isClear(clue('Вилла Ботаника', 'BOTANICA: двухспальные виллы в 15 минутах от пляжа'), false), 'one name is not enough for another actor: they film the same villas');
assert.equal(M.headline('🔥 12-я серия.\n\nИ вот мы добрались #пхукет'), '12-я серия.');
assert.equal(M.headline('#пхукет #вилла\n✨\nТри пляжных клуба 🌴 на западе острова:'), 'Три пляжных клуба на западе острова');
assert.equal(M.headline(''), null); assert.equal(M.headline(null), null);
assert.ok(M.headline('Слово '.repeat(40)).length <= 91);

// ---- Days --------------------------------------------------------------------------------------------------------
const FROM = '2026-12-18', CLOSED = '2026-12-25'; // today is the 26th
const card = (id, member, title, o = {}) => ({ id, member, title, places: [], status: 'editing', publishedAt: null, createdAt: '2026-12-01T00:00:00.000Z', mark: null, takenBackAt: null, fromPost: false, ...o });
const went = (id, member, title, day, o = {}) => card(id, member, title, { status: 'published', publishedAt: day, mark: 'site', ...o });
/** `at` is the time in Phuket. */
const post = (id, at, caption = 'Обзор', o = {}) => ({ id, at: new Date(at + ':00+07:00').toISOString(), day: at.slice(0, 10), hour: Number(at.slice(11, 13)), caption, cardId: null, proven: false, ...o });
const plan = (id, member) => ({ id, member });
/** What the site stores after a run. */
function store(s, r) {
  const cards = s.cards.map(c => {
    const o = r.out.find(x => x.card === c.id), b = r.back.find(x => x.card === c.id);
    if (b) return { ...c, status: c.fromPost ? 'cancelled' : 'editing', publishedAt: null, mark: null };
    return o && (c.status !== 'published' || c.publishedAt !== o.day) ? { ...c, status: 'published', publishedAt: o.day, mark: 'site' } : c;
  });
  for (const n of r.create) cards.push(went('new-' + n.post, n.member, 'Заголовок', n.day, { fromPost: true, createdAt: '2026-12-26T00:00:00.000Z' }));
  const posts = s.posts.map(p => {
    const o = r.out.find(x => x.post === p.id), n = r.create.find(x => x.post === p.id);
    return { ...p, cardId: n ? 'new-' + p.id : o?.card ?? null, proven: n ? true : !!o?.proven };
  });
  return { ...s, cards, posts };
}
function run(name, s) {
  const input = { from: FROM, closed: CLOSED, slots: {}, posts: [], cards: [], ...s };
  const r = arrange(input), after = store(input, r), again = arrange(after);
  assert.deepEqual([again.create, again.back], [[], []], name + ': a second run changes nothing');
  for (const o of again.out) assert.equal(after.cards.find(c => c.id === o.card).publishedAt, o.day, name + ': dates are stable');
  assert.deepEqual(again.empty, r.empty, name + ': empty days are stable');
  const days = {}; for (const c of after.cards) if (c.status === 'published') days[c.publishedAt] = [days[c.publishedAt], c.id].filter(Boolean).join('+');
  return { ...r, days, after };
}
let r;

// The planned video came out: words prove it, or nothing speaks against it.
const queue = [card('harn', 'Андрей', 'Почему многие выбирают пляж най харн'), card('gta', 'Андрей', 'Гта обзор виллы Хармони'), card('akara', 'Александр', 'Вилла Акара, часть 2'), card('clubs', 'Лиза', '3 бич клаба: Catch, Carpe Diem')];
r = run('plan, proven', { cards: queue, posts: [post('p', '2026-12-26T14:00', 'Пляж Най Харн на юге острова')], slots: { '2026-12-26': plan('harn', 'Андрей') } });
assert.deepEqual(r.out, [{ post: 'p', card: 'harn', day: '2026-12-26', proven: true }]);
r = run('plan, assumed', { cards: queue, posts: [post('p', '2026-12-26T14:00', 'Сколько стоит жить на острове?')], slots: { '2026-12-26': plan('harn', 'Андрей') } });
assert.deepEqual(r.out, [{ post: 'p', card: 'harn', day: '2026-12-26', proven: false }]);

// Another video of the same actor: it takes the day, the planned one stays in the queue, also when the site had already counted it.
r = run('swap', { cards: queue, posts: [post('p', '2026-12-26T14:00', 'Любимый пляж Най Харн')], slots: { '2026-12-26': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.back], [{ '2026-12-26': 'harn' }, []]);
const counted = [went('gta', 'Андрей', 'Гта обзор виллы Хармони', '2026-12-25'), queue[0]];
r = run('swap after the day was counted', { cards: counted, posts: [post('p', '2026-12-25T21:30', 'Любимый пляж Най Харн')], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.back], [{ '2026-12-25': 'harn' }, [{ card: 'gta', day: '2026-12-25', other: true }]]);

// Nothing came out: the card goes back when the day is certainly over, the day stays with its actor. Before that nothing moves.
r = run('nothing out', { cards: [counted[0]], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.back, r.empty], [{}, [{ card: 'gta', day: '2026-12-25', other: false }], { '2026-12-25': 'Андрей' }]);
r = run('not certain yet', { closed: '2026-12-24', cards: [counted[0]], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.back, r.empty], [{ '2026-12-25': 'gta' }, [], {}]);

// Another actor needs much more than one common name; two equally good cards decide nothing.
r = run('other actor, weak', { cards: queue, posts: [post('p', '2026-12-26T14:00', 'Проект AKARA рядом с пляжем')], slots: { '2026-12-26': plan('gta', 'Андрей') } });
assert.equal(r.days['2026-12-26'], 'gta');
r = run('other actor, clear', { cards: queue, posts: [post('p', '2026-12-26T14:00', 'Лучшие клубы: Catch и Carpe Diem')], slots: { '2026-12-26': plan('gta', 'Андрей') } });
assert.equal(r.days['2026-12-26'], 'clubs');
const twice = [card('one', 'Лиза', 'Вилла Ботаника'), card('two', 'Александр', 'Вилла Ботаника, закадровый голос'), card('plan', 'Александр', 'Двухспальная вилла в Банг Тао')];
r = run('tie', { cards: twice, posts: [post('p', '2026-12-26T14:00', 'BOTANICA: виллы у леса')], slots: { '2026-12-26': plan('plan', 'Александр') } });
assert.equal(r.days['2026-12-26'], 'plan');

// A person's mark is never touched, and a card a person took back is not offered for that post again.
r = run('person', { cards: [went('gta', 'Андрей', 'Гта обзор виллы Хармони', '2026-12-25', { mark: 'person' }), queue[0]], posts: [post('p', '2026-12-25T21:30', 'Любимый пляж Най Харн')], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.back], [{ '2026-12-25': 'gta' }, []]);
r = run('person, nothing on Instagram', { cards: [went('gta', 'Андрей', 'Гта', '2026-12-25', { mark: 'person' })], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.back, r.empty], [{ '2026-12-25': 'gta' }, [], {}]);
r = run('person corrects the site', { cards: [went('gta', 'Андрей', 'Гта', '2026-12-25'), went('harn', 'Андрей', 'Пляж', '2026-12-25', { mark: 'person' })], posts: [post('p', '2026-12-25T21:30', 'Обзор', { cardId: 'gta' })], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.out[0].card, r.back.map(b => b.card)], [{ '2026-12-25': 'harn' }, 'harn', ['gta']]);
r = run('taken back', { cards: [card('gta', 'Андрей', 'Гта обзор виллы Хармони', { takenBackAt: '2026-12-26T03:00:00.000Z' })], posts: [post('p', '2026-12-25T21:30', 'Вилла Хармони')], slots: { '2026-12-25': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.create], [{ '2026-12-25': 'new-p' }, [{ post: 'p', day: '2026-12-25', member: 'Андрей' }]]);

// A day with only a name gets a card of that actor; nobody's day gets none.
r = run('only a name', { posts: [post('p', '2026-12-25T18:00')], slots: { '2026-12-25': plan(null, 'Юля') } });
assert.deepEqual([r.create, r.empty], [[{ post: 'p', day: '2026-12-25', member: 'Юля' }], {}]);
r = run('nobody', { posts: [post('p', '2026-12-25T18:00')], slots: { '2026-12-25': plan(null, 'Свободно') } });
assert.deepEqual([r.create, r.out, r.empty], [[], [], {}]);

// Posted after midnight: it is the video of the evening before, also over the end of the month. Unless that day has its own.
const two = [card('a', 'Лиза', 'Кафе'), card('b', 'Андрей', 'Налоги')];
r = run('midnight', { cards: two, posts: [post('p', '2026-12-26T00:40')], slots: { '2026-12-25': plan('a', 'Лиза'), '2026-12-26': plan('b', 'Андрей') } });
assert.deepEqual([r.days, r.empty], [{ '2026-12-25': 'a' }, {}]);
r = run('midnight, month end', { from: '2026-12-26', closed: '2026-12-31', cards: two, posts: [post('p', '2027-01-01T00:20')], slots: { '2026-12-31': plan('a', 'Лиза'), '2027-01-01': plan('b', 'Андрей') } });
assert.equal(r.days['2026-12-31'], 'a');
r = run('midnight, day taken', { cards: two, posts: [post('p', '2026-12-25T12:00'), post('q', '2026-12-26T00:40')], slots: { '2026-12-25': plan('a', 'Лиза'), '2026-12-26': plan('b', 'Андрей') } });
assert.deepEqual(r.days, { '2026-12-25': 'a', '2026-12-26': 'b' });

// Two on one day fill the empty day before, each with its own card, whatever the order. Without an empty day the extra one waits.
const pair = { '2026-12-24': plan('a', 'Лиза'), '2026-12-25': plan('b', 'Андрей') };
r = run('two, one late', { cards: two, posts: [post('p', '2026-12-25T09:30'), post('q', '2026-12-25T21:00')], slots: pair });
assert.deepEqual([r.days, r.empty], [{ '2026-12-24': 'a', '2026-12-25': 'b' }, {}]);
const named = [card('a', 'Лиза', 'Кафе Nana'), card('b', 'Андрей', 'Проект Casa Boho Layan')];
r = run('two, reverse order', { cards: named, posts: [post('p', '2026-12-25T09:30', 'Новый проект Casa Boho в Layan'), post('q', '2026-12-25T21:00')], slots: pair });
assert.deepEqual([r.days, r.out.find(o => o.post === 'p').card], [{ '2026-12-24': 'a', '2026-12-25': 'b' }, 'b']);
r = run('two, no empty day', { cards: [...two, went('x', 'Юля', 'Часть 1', '2026-12-24')], posts: [post('x', '2026-12-24T12:00', 'Обзор', { cardId: 'x' }), post('p', '2026-12-25T09:30'), post('q', '2026-12-25T21:00')], from: '2026-12-24', slots: { ...pair, '2026-12-24': plan('x', 'Юля') } });
assert.deepEqual([r.days, r.create], [{ '2026-12-24': 'x', '2026-12-25': 'b' }, []]);
r = run('two marked by a person', { cards: [went('a', 'Лиза', 'Кафе', '2026-12-25', { mark: 'person' }), went('b', 'Андрей', 'Налоги', '2026-12-25', { mark: 'person' })], posts: [post('p', '2026-12-25T09:30'), post('q', '2026-12-25T21:00')], slots: { '2026-12-24': plan(null, 'Юля') } });
assert.deepEqual([r.days, r.out.length, r.empty], [{ '2026-12-25': 'a+b' }, 2, { '2026-12-24': 'Юля' }]);

// An assumption is corrected as soon as a later post clearly is that video: the two changed places. With only a name on the later day the earlier post gets a card of its own.
r = run('assumed earlier', { cards: [went('harn', 'Андрей', 'Почему выбирают пляж най харн', '2026-12-20'), queue[1]], posts: [post('old', '2026-12-20T14:00', 'Сколько стоит жить на острове?', { cardId: 'harn' }), post('p', '2026-12-26T14:00', 'Любимый пляж Най Харн')], slots: { '2026-12-20': plan('harn', 'Андрей'), '2026-12-26': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.create, r.out.find(o => o.post === 'old').proven], [{ '2026-12-20': 'gta', '2026-12-26': 'harn' }, [], false]);
r = run('assumed earlier, long ago', { from: '2026-12-22', cards: [went('harn', 'Андрей', 'Почему выбирают пляж най харн', '2026-12-10'), queue[1]], posts: [post('old', '2026-12-10T14:00', 'Сколько стоит жить на острове?', { cardId: 'harn' }), post('p', '2026-12-26T14:00', 'Любимый пляж Най Харн')], slots: { '2026-12-26': plan('gta', 'Андрей') } });
assert.deepEqual([r.days, r.create], [{ '2026-12-10': 'gta', '2026-12-26': 'harn' }, []]);
r = run('assumed earlier, only a name', { cards: [went('harn', 'Андрей', 'Почему выбирают пляж най харн', '2026-12-20')], posts: [post('old', '2026-12-20T14:00', 'Сколько стоит жить на острове?', { cardId: 'harn' }), post('p', '2026-12-26T14:00', 'Любимый пляж Най Харн')], slots: { '2026-12-26': plan(null, 'Андрей') } });
assert.deepEqual([r.days, r.create], [{ '2026-12-20': 'new-old', '2026-12-26': 'harn' }, [{ post: 'old', day: '2026-12-20', member: 'Андрей' }]]);
// Seen together for the first time (connected weeks later): one clear caption is enough for both, whichever day it is on.
for (const [first, second] of [['Сколько стоит жить на острове?', 'Любимый пляж Най Харн'], ['Обзор виллы Хармони', 'Сколько стоит жить на острове?']]) {
  r = run('changed places', { cards: [went('harn', 'Андрей', 'Почему выбирают пляж най харн', '2026-12-20'), went('gta', 'Андрей', 'Гта обзор виллы Хармони', '2026-12-23')], posts: [post('p', '2026-12-20T14:00', first), post('q', '2026-12-23T14:00', second)], slots: { '2026-12-20': plan('harn', 'Андрей'), '2026-12-23': plan('gta', 'Андрей') } });
  assert.deepEqual([r.days['2026-12-20'], r.days['2026-12-23'], r.create, r.back], ['gta', 'harn', [], []]);
}
r = run('proven stays', { cards: [went('harn', 'Андрей', 'Почему выбирают пляж най харн', '2026-12-20'), queue[1]], posts: [post('old', '2026-12-20T14:00', 'Най Харн', { cardId: 'harn', proven: true }), post('p', '2026-12-26T14:00', 'Снова пляж Най Харн')], slots: { '2026-12-26': plan('gta', 'Андрей') } });
assert.deepEqual(r.days, { '2026-12-20': 'harn', '2026-12-26': 'gta' });

// The person who made a card from a post obsolete by marking the right one: the made one is taken away.
r = run('made card replaced', { cards: [went('new-p', 'Юля', 'Заголовок', '2026-12-25', { fromPost: true }), went('real', 'Юля', 'Часть 13', '2026-12-25', { mark: 'person' })], posts: [post('p', '2026-12-25T18:00', 'Обзор', { cardId: 'new-p', proven: true })], slots: { '2026-12-25': plan(null, 'Юля') } });
assert.deepEqual([r.days, r.back.map(b => b.card)], [{ '2026-12-25': 'real' }, ['new-p']]);

console.log('instagram days: ok');
