/**
 * Which planned video is this Instagram post? Plain word comparison by the site's own code: no AI, no network, no guessing.
 * A caption rarely repeats the working title, so only the beginning of it and only telling words count: names of villas, places,
 * the number of an episode. When the words do not settle it, the plan stays as it is (Данил, 26 Dec 2026).
 * Tuned on all 156 captions of the account up to 25 Dec 2026; the typical ones are in scripts/test-instagram-days.mjs.
 */

/** The caption opens with what the video is about; further down come lists of nearby schools, beaches and clubs. */
const OPENING = 250;

const CYRILLIC = new Map([...'абвгдежзийклмнопрстуфхцчшщыэюя'].map((c, i) => [c, 'a b v g d e zh s i i k l m n o p r s t u f h c ch sh sh i e iu ia'.split(' ')[i]]));

/** One spelling for a word in any form and alphabet: «Акара» = AKARA, «Ботаника» = Botanica, «Фитнес» = Fitness, «Пхукете» = Phuket. */
export function stem(word: string): string {
  const w = word.toLowerCase().normalize('NFD').replace(/[\p{M}ьъ]/gu, '');
  const latin = /[а-я]/.test(w)
    ? [...w].map(c => CYRILLIC.get(c) ?? c).join('').replace(/ph/g, 'f')
    : w.replace(/ph/g, 'f').replace(/([tk])h/g, '$1').replace(/ee|ea/g, 'i').replace(/oo|ou/g, 'u').replace(/ck/g, 'k').replace(/c(?!h)/g, 'k')
      .replace(/w/g, 'v').replace(/x/g, 'ks').replace(/y/g, 'i').replace(/q/g, 'k').replace(/z/g, 's');
  const cut = latin.replace(/(.)\1+/g, '$1').slice(0, 7), base = cut.replace(/[aeiou]+$/, '');
  return base.length < 3 ? cut : base;
}

/** Words that say nothing about which video it is: those in the opening of many captions, function words, words about the work itself. */
const COMMON = new Set(`пхукет вилла villas недвижимость пляж бассейн всего здесь собственный спальни комплекс отдых остров район локация проект который банг тао бангтао жизнь
  квартира море инвестиции современный цена самых сегодня атмосфера место просторная жилой застройщик получите инфраструктура рассрочка красивый архитектура отличный рядом площадь
  интересно туристов най янг приватность идеальная переходи профиль минут другой просто вариант многие стоит планировки строительство зоны серия тропическая сейчас только
  международный большая новый готовая апартаменты премиальный территория роскошная аренда год кафе ресторан школа лет подписывайся даже сезон комфорт условия престижный курортная
  уютные гостиная метров закрытый покупатели семья семьи семейный хотите время стильный кухня необычный объект дом доступные низкий возможность пространство дача продажа сдача
  совершенно природа панорамный вид видами стиль высокий спокойная комментарий title boat avenue потому покупка таиланд важная прямо стоимость фитнес
  для что это эта эти этот так там тут где как кто чем если или без под над при про вам вас нам нас мой моя наш ваш весь вся все был быть есть уже еще раз два три они она оно его когда
  почему какой какая какую такой очень можно нужно конец the and for with
  обзор интервью часть сериал ролик рилс диалог голос закадровый шуточный реклама рекламный пьяный монтаж озвучка сценарий юмор ольга юля лиза марк андрей лада александр
  пойдем покажу выбирают выбрать выбираем лучший дети детьми beach club бич клаб клуб viewpoint residence resort hotel отель house home pool park bar`.split(/\s+/).map(stem));

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** «100 000» is one number. Only long numbers (prices) tell videos apart. */
const oneNumber = (s: string) => s.replace(/(\d)[ \u00a0](?=\d{3}(?!\d))/g, '$1');
const digits = (w: string) => /^\d+$/.test(w);
const keyOf = (w: string) => (digits(w) ? w : stem(w));
const telling = (w: string) => (digits(w) ? w.length > 3 : w.length > 2 && !COMMON.has(stem(w)));
/** «Най Харн» = «Найхарн»: short neighbours are also compared as one word. */
const joined = (a: string | undefined, b: string | undefined) => (a && b && a.length < 5 && b.length < 5 && !digits(a) && !digits(b) ? stem(a + b) : null);

/** The number of an episode: «Часть 12», «12-я серия», «Серия №9». */
export function episodeOf(text: string): number | null {
  const m = /(?:част[ьи]|сери[яи])\s*№?\s*(\d{1,3})|(\d{1,3})\s*-?\s*(?:ая|ую|я|й|ю)?\s+(?:част[ьи]|сери[яию])/iu.exec(text);
  return m ? Number(m[1] ?? m[2]) : null;
}

/** Words of the opening → whether the caption writes them as a name (Latin letters, or a capital letter inside a sentence). */
export type Opening = { words: Map<string, boolean>; episode: number | null };
export function readOpening(caption: string): Opening {
  const text = oneNumber(caption).slice(0, OPENING);
  const words = new Map<string, boolean>();
  const add = (key: string | null, name: boolean) => { if (key) words.set(key, words.get(key) || name); };
  let prev: { w: string; name: boolean } | null = null;
  for (const m of text.matchAll(WORD)) {
    const w = m[0], before = text.slice(0, m.index).trimEnd();
    const inside = /[\p{L}\p{N},—–-]$/u.test(before);
    const name = /^[a-z]/i.test(w) || (digits(w) && w.length > 3) || (inside && /^\p{Lu}\p{Ll}/u.test(w));
    add(keyOf(w), name);
    if (prev) add(joined(prev.w, w), name || prev.name);
    prev = { w, name };
  }
  return { words, episode: episodeOf(text) };
}

export type Titled = { title: string; places: string[] };
/** The telling words of a title and of each place, each also joined with its neighbours. Read once per card: a run compares it with several posts. */
type Read = { texts: string[][][]; episode: number | null };
const cache = new WeakMap<Titled, Read>();
function read(card: Titled): Read {
  let r = cache.get(card);
  if (!r) {
    const texts = [card.title, ...card.places].map(text => {
      const list = oneNumber(text).match(WORD) ?? [];
      return list.flatMap((w, i) => (telling(w) ? [[keyOf(w), joined(list[i - 1], w), joined(w, list[i + 1])].filter((k): k is string => !!k)] : []));
    }).filter(units => units.length);
    cache.set(card, r = { texts, episode: texts.length ? null : episodeOf(card.title) });
  }
  return r;
}
/** hits: telling words of the card found in the opening; names: how many of them are names; share: how much of the title (or of a place) they cover. */
export type Clue = { hits: number; names: number; share: number; episode: boolean };
export function compare(card: Titled, seen: Opening): Clue {
  const { texts, episode } = read(card), found = new Map<string, boolean>();
  let share = 0;
  for (const units of texts) {
    let hit = 0;
    for (const keys of units) {
      const key = keys.find(k => seen.words.has(k));
      if (key) { hit++; found.set(keys[0], found.get(keys[0]) || seen.words.get(key)!); }
    }
    share = Math.max(share, hit / units.length);
  }
  return { hits: found.size, names: [...found.values()].filter(Boolean).length, share, episode: episode !== null && episode === seen.episode };
}

/**
 * Does the caption clearly speak of this card? Another actor than planned needs much more: the actor is what matters most,
 * and different actors often film the same villa.
 */
export const isClear = (c: Clue, sameActor: boolean) => c.episode || (sameActor
  ? (c.names >= 1 && c.share >= 0.5) || (c.hits >= 2 && c.share >= 0.6)
  : c.names >= 1 && c.hits >= 3 && c.share >= 0.6);
export const weight = (c: Clue) => (c.episode ? 100 : c.hits);

/** The real title of a post: its first line without emoji and hashtags, cut at a sentence end when it is long. */
export function headline(caption: string | null | undefined, max = 90): string | null {
  for (const raw of (caption ?? '').split('\n')) {
    const line = raw.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f\u20e3▪•]+/gu, ' ').replace(/\s+/g, ' ')
      .replace(/^[^\p{L}\p{N}«"$]+|[\s|:;,—–-]+$/gu, '').trim();
    if ((line.match(/\p{L}/gu) ?? []).length < 3) continue;
    if (line.length <= max) return line;
    const sentence = /^.{15,}[.!?…](?=\s|$)/u.exec(line.slice(0, max + 1))?.[0];
    return sentence ?? line.slice(0, max).replace(/\s+\S*$/, '').replace(/[\s,;:—–-]+$/, '') + '…';
  }
  return null;
}
