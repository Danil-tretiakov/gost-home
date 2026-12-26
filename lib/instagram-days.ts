import { compare, isClear, readOpening, weight, type Clue } from './instagram-match';
import { VACANT } from './publish-plan';

/**
 * What really came out on each day (Данил, 26 Dec 2026: the calendar must not get mixed up when nobody watches it).
 * Instagram is the fact, the plan is the assumption. Pure: gets the posts and the cards of the last days, says which card each post is.
 *
 * - One Reels a day. A second one on the same day fills the empty day next to it (posted late or early).
 * - A mark made by a person always wins. A link found earlier is kept.
 * - The caption clearly speaks of another card of the same actor: that card came out, the planned one goes back to the queue.
 *   When that card stood on another day which also had a post, the two changed places (all three mix-ups of December 2026 were that).
 * - Words do not settle it: the plan stays, the calendar only shows the real headline.
 * - The day had only a name: the post becomes a card of that actor. Nobody's day: it stays without a card, no guessing.
 * - A day is over and Instagram had no Reels: its card goes back to the queue, the day stays with its actor, nobody else moves.
 */
export type Post = { id: string; at: string; day: string; hour: number; caption: string; cardId: string | null; /** The card was found by words, not assumed from the plan. */ proven: boolean };
export type Card = {
  id: string; member: string; title: string; places: string[]; status: string; publishedAt: string | null; createdAt: string;
  /** Who said «Выложено»: a person or the site itself. */
  mark: 'person' | 'site' | null;
  /** When a person took «Выложено» back: this card is not an earlier post. */
  takenBackAt: string | null;
  /** Made from a post of a day that had only a name. */
  fromPost: boolean;
};
export type Slot = { id: string | null; member: string };
export type Days = {
  /** Reels from `from` to today, plus older ones whose card was only assumed (they may give it away, never get a new one by themselves). */
  posts: Post[]; cards: Card[];
  /** Who and what the plan had on each day. */
  slots: Record<string, Slot | undefined>;
  from: string;
  /** Last day that is certainly over and seen in full. */
  closed: string;
};
export type Result = {
  /** Every post with a card, unchanged ones included. */
  out: { post: string; card: string; day: string; proven: boolean }[];
  create: { post: string; day: string; member: string }[];
  back: { card: string; day: string; other: boolean }[];
  /** Days over without a Reels → whose day it was. */
  empty: Record<string, string>;
};

/** What the hourly check remembers between runs, in app_settings. */
export const INSTAGRAM_STATE_KEY = 'instagram_state';
export type InstagramState = {
  /** Last day the calendar was compared. */
  checked: string | null;
  slots: Record<string, Slot>;
  /** Days without a Reels → whose day it was (Result.empty). */
  empty: Record<string, string>;
  /** First reading of old posts: where it goes on, null = all read, undefined = not begun. */
  older?: string | null;
  /** Days of the account already asked for: `from`…`to`, going back to `first`. */
  days?: { first: string; from: string; to: string };
  /** What went wrong last time, in words for people. */
  trouble: { posts?: string; figures?: string };
};
export function parseInstagramState(value: string | null | undefined): InstagramState {
  let x: Partial<InstagramState> | null = null;
  try { x = JSON.parse(value ?? '') as Partial<InstagramState> | null; } catch { /* nothing stored yet */ }
  return { ...x, checked: x?.checked ?? null, slots: x?.slots ?? {}, empty: x?.empty ?? {}, trouble: x?.trouble ?? {} };
}

export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
/** Posts of older days keep the day they have: only fresh ones are still looked at together. */
const SETTLED = 4, NEAR = 3, NIGHT = 4;

export function arrange({ posts: all, cards, slots, from, closed }: Days): Result {
  const byId = new Map(cards.map(c => [c.id, c]));
  const valid = (p: Post) => { const c = p.cardId ? byId.get(p.cardId) : undefined; return c?.status === 'published' && c.publishedAt ? c : undefined; };
  const recent = all.filter(p => p.day >= from).sort((a, b) => a.at.localeCompare(b.at));
  const last = addDays(closed, 1);

  // 1. Which day does each post fill? A day a person has set stays, a post after midnight belongs to the evening before.
  const personal = (c: Card) => c.mark === 'person' && c.status === 'published' && !!c.publishedAt;
  const byPerson = (d: string) => cards.filter(c => personal(c) && c.publishedAt === d).length;
  const dayOf = new Map<Post, string>();
  const onDay = (d: string) => recent.filter(p => dayOf.get(p) === d);
  for (const p of recent) {
    const before = addDays(p.day, -1), c = valid(p);
    const kept = c && (personal(c) || p.day <= addDays(last, -SETTLED)) ? c.publishedAt : null;
    dayOf.set(p, kept ?? (p.hour < NIGHT && before >= from && !onDay(before).length ? before : p.day));
  }
  for (const d of new Set(recent.map(p => dayOf.get(p)!))) {
    const free = (e: string) => e >= from && e <= closed && !onDay(e).length && !byPerson(e);
    for (let group = onDay(d); group.length > Math.max(1, byPerson(d)); group = onDay(d)) {
      const near = Array.from({ length: NEAR }, (_, i) => i + 1);
      const early = near.map(i => addDays(d, -i)).find(free), late = near.map(i => addDays(d, i)).find(free);
      if (early) dayOf.set(group[0], early); else if (late) dayOf.set(group[group.length - 1], late); else break;
    }
  }

  // 2. Which card is it? People first, then what was found before, then words, then the plan.
  const cardOf = new Map<Post, { card: Card; proven: boolean; day?: string }>();
  const postOf = new Map<Card, Post>();
  const give = (p: Post, card: Card, proven: boolean, day?: string) => { cardOf.set(p, { card, proven, day }); postOf.set(card, p); };
  for (const c of cards) {
    if (!personal(c) || c.publishedAt! < from) continue;
    const here = onDay(c.publishedAt!).filter(p => !cardOf.has(p));
    const p = here.find(x => x.cardId === c.id) ?? (here.length > 1 ? here.find(x => isClear(compare(c, readOpening(x.caption)), true)) : undefined) ?? here[0];
    if (p) give(p, c, true);
  }
  for (const p of all) {
    const c = valid(p);
    if (c && !cardOf.has(p) && !postOf.has(c) && (p.day < from || c.publishedAt === dayOf.get(p))) give(p, c, p.proven);
  }
  const existed = (c: Card, p: Post) => c.createdAt <= p.at && !(c.takenBackAt && c.takenBackAt > p.at);
  const waiting = (c: Card, p: Post) => c.status !== 'cancelled' && !c.fromPost && !postOf.has(c) && c.mark !== 'person' && existed(c, p) && (c.status !== 'published' || c.publishedAt! >= from);
  /** Came out only by assumption: clear words of a later post show when it really did. */
  const assumed = (c: Card, p: Post) => { const q = postOf.get(c); return !!q && !cardOf.get(q)!.proven && !c.fromPost && q.at < p.at && existed(c, p); };
  const create: Result['create'] = [];
  const fresh = recent.filter(p => !cardOf.has(p));
  const plan = new Map(Object.entries(slots).map(([d, s]) => [d, s?.id ? byId.get(s.id) : undefined])), planned = (d: string) => plan.get(d);
  for (const p of fresh) {
    const day = dayOf.get(p)!, slot = slots[day], own = planned(day), seen = readOpening(p.caption);
    const mine = own && waiting(own, p) ? compare(own, seen) : null;
    let best: { card: Card; clue: Clue } | null = null, tie = false;
    for (const card of cards) {
      if (card === own || !(waiting(card, p) || (card.member === slot?.member && assumed(card, p)))) continue;
      const clue = compare(card, seen);
      if (!weight(clue) || (best && weight(clue) < weight(best.clue))) continue;
      tie = !!best && weight(clue) === weight(best.clue); best = { card, clue };
    }
    const need = mine ? weight(mine) + (weight(mine) ? 2 : 1) : 1;
    // On a day that belongs to nobody there is no plan to prefer.
    const sameActor = best && (!slot || slot.member === VACANT || slot.member === best.card.member);
    if (best && !tie && isClear(best.clue, !!sameActor) && weight(best.clue) >= need) {
      const { card } = best, loser = postOf.get(card), other = own && own.member === card.member && onDay(day).length === 1 && waiting(own, p) ? own : null;
      give(p, card, true);
      if (loser) {
        cardOf.delete(loser);
        if (other && existed(other, loser)) give(loser, other, false, card.publishedAt!); else create.push({ post: loser.id, day: card.publishedAt!, member: card.member });
      } else if (other) { const its = [...plan].find(([d, c]) => c === card && d !== p.day); if (its) plan.set(its[0], other); }
    } else if (mine && own && isClear(mine, true)) give(p, own, true);
  }
  for (const p of fresh) {
    if (cardOf.has(p)) continue;
    let d = dayOf.get(p)!, own = planned(d);
    // Two videos of one day changed places: each goes to the day of its own card.
    const taker = own && postOf.get(own);
    if (taker && taker.day === p.day && taker !== p && planned(dayOf.get(taker)!)) { const e = dayOf.get(taker)!; dayOf.set(taker, d); dayOf.set(p, e); d = e; own = planned(d); }
    if (own && waiting(own, p)) { give(p, own, false); continue; }
    const member = slots[d]?.member;
    if (member && member !== VACANT && onDay(d).length === 1 && !byPerson(d)) create.push({ post: p.id, day: d, member });
  }

  // 3. What did not come out goes back, days without a Reels keep their actor.
  const back: Result['back'] = [];
  for (const c of cards) {
    if (c.status !== 'published' || c.mark !== 'site' || !c.publishedAt || c.publishedAt < from || postOf.has(c)) continue;
    const other = onDay(c.publishedAt).length > 0;
    if (other || c.publishedAt <= closed) back.push({ card: c.id, day: c.publishedAt, other });
  }
  const empty: Result['empty'] = {};
  for (let d = from; d <= closed; d = addDays(d, 1)) { const m = slots[d]?.member; if (m && m !== VACANT && !onDay(d).length && !byPerson(d)) empty[d] = m; }
  return { out: [...cardOf].map(([p, { card, proven, day }]) => ({ post: p.id, card: card.id, day: day ?? (p.day < from ? card.publishedAt! : dayOf.get(p)!), proven })), create, back, empty };
}
