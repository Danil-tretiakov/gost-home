import { planForMonth, type PlanSettings } from './plan-settings';

/**
 * Automatic Reels publishing schedule. Nobody types publish dates any more: every Reels item that is not published
 * or cancelled gets its day from this plan, and the plan is recomputed after each change (see /api/content/resync).
 *
 * Rules (Данил, 3 Dec 2026):
 * - one Reels per day, actors take turns;
 * - Юля every `yuliaIntervalDays` days, counted from her latest real publication (or planned slot);
 * - everyone else by their monthly target, the one who is most "overdue" against their ideal spacing goes first,
 *   never the same actor two days in a row when someone else can take the day;
 * - and not «через один» where it can be avoided (Данил, 14 Dec 2026): an actor waits until two other Reels have gone out
 *   since their last one, unless their remaining monthly quota would no longer fit at that pace in the rest of the month;
 * - when all monthly targets are used up, Марк closes the remaining days;
 * - while Марк is paused (target 0), days nobody has a quota for stay free (VACANT), spread evenly like one more actor,
 *   until Данил gives them to someone (22 Dec 2026): `freeDaysTo` in the plan settings names who takes them in a month;
 * - a day Данил gave to someone himself (`fixedDays` in the plan settings, 26 Dec 2026: «29 поставить Андрея, Юлю 31 оставить») is theirs:
 *   the rotation goes around it, does not put them right before or after it and counts it in their monthly target;
 * - facts win: published items stay on their actual date and move the rotation (e.g. Юля out on 2 Dec instead of Лиза);
 * - a not-yet-published item already dated today stays today (that post is being prepared right now);
 * - a day that is over without «Выложено» counts as published on that day (overdueToPublish below, Данил, 15 Dec 2026),
 *   so a forgotten mark no longer shifts everyone after it.
 * - a day that is over with only a name on it (no card) stays with that actor: plan.heldDays, see heldDays() below (26 Dec 2026).
 *   Otherwise the day turned blank, its actor was owed one more day and everybody after it got new dates.
 * Within one actor the most ready video goes first (approved → … → planned), then the older date. A video Данил put on a day himself
 * (`fixedReels` in the plan settings, 1 Jan 2027: «Деда Мороза на 5 число, поменяй местами») waits for that day and takes it if the day is
 * its actor's. Only the order inside one actor changes, the actors keep their days. Once that day is over it is a video like any other.
 */

export type ScheduleItem = {
  id: string; revision?: number; type: string; primaryMember: string; productionStatus: string;
  plannedPublishDate: string | null; publishedAt: string | null; createdAt?: string; updatedAt?: string;
};

export type DaySlot = { date: string; member: string; itemId: string | null; title?: string };

const DAY = 86_400_000;
const num = (iso: string) => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY);
const iso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const daysIn = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
const READY = ['approved', 'awaiting_feedback', 'changes_requested', 'editing', 'shot', 'planned', 'paused'];
const YULIA = 'Юля';
const FILLER = 'Марк';
/** Takes the place of an actor on the days no active actor covers. Never stored: a free slot has no item. */
export const VACANT = 'Свободно';
/** Days between two posts of the same actor when possible: 3 = at least two other Reels in between («не через один»). */
const SPACING = 3;

/** Is this item scheduled by the plan (Reels, still to be published)? */
export const isSchedulable = (i: ScheduleItem) => i.type === 'reel' && i.productionStatus !== 'published' && i.productionStatus !== 'cancelled';

/** Every working stage. «Сценарий» too (Данил, 26 Dec 2026): stages are often not updated in time, and what stood on a day must stay there. */
const AUTO_PUBLISH_FROM = ['planned', 'shot', 'editing', 'awaiting_feedback', 'changes_requested', 'approved'];
/** Calendar day in Phuket of a stored timestamp (Thailand is UTC+7 all year, no daylight saving). */
const phuketDay = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);

/**
 * Reels whose publish day is over while nobody pressed «Выложено» (Данил, 15 Dec 2026: «если я забыл отметить, пусть
 * отмечается выложенным», otherwise the rotation shifts). They are marked published on their planned day (lib/resync.ts),
 * which keeps the plan exactly as it was. Left to the schedule instead, which gives them a new day as before:
 * - an item created after that day (a past date typed into a new card);
 * - «Выложено» taken back: applyStatusChange clears the past day, so it is not marked again. Other edits after the day do not matter;
 * - a day that already has a published Reels (another video went out instead). At most one item per day.
 */
export function overdueToPublish<T extends ScheduleItem>(items: T[], today: string): T[] {
  const taken = new Set(items.filter(i => i.type === 'reel' && i.productionStatus === 'published' && i.publishedAt).map(i => i.publishedAt!));
  const existed = (i: T) => { const t = Date.parse(i.createdAt ?? ''); return !Number.isFinite(t) || phuketDay(t) <= i.plannedPublishDate!; };
  const due = items.filter(i => i.type === 'reel' && AUTO_PUBLISH_FROM.includes(i.productionStatus) && !!i.plannedPublishDate && i.plannedPublishDate < today && existed(i))
    .sort((a, b) => a.plannedPublishDate!.localeCompare(b.plannedPublishDate!) || READY.indexOf(a.productionStatus) - READY.indexOf(b.productionStatus)
      || (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
  const out: T[] = [];
  for (const i of due) if (!taken.has(i.plannedPublishDate!)) { taken.add(i.plannedPublishDate!); out.push(i); }
  return out;
}

/** Does any Reels still to be published carry a day that is already over? Then the stored schedule needs a catch-up (lib/resync.ts). */
export const hasPastDates = (items: ScheduleItem[], today: string) => items.some(i => isSchedulable(i) && !!i.plannedPublishDate && i.plannedPublishDate < today);

/**
 * Day-by-day plan from `today` for `horizon` days. Returns one slot per day: who publishes and which item (null = the
 * actor's video still has to be prepared). Every schedulable item gets exactly one day as long as the horizon allows.
 */
export function publishPlan(items: ScheduleItem[], today: string, plan: PlanSettings, horizon = 120): DaySlot[] {
  const reels = items.filter(i => i.type === 'reel' && i.productionStatus !== 'cancelled');
  const published = reels.filter(i => i.productionStatus === 'published' && i.publishedAt);
  const t0 = num(today);

  // Rotation state from facts before today.
  const last = new Map<string, number>();
  const monthCount = new Map<string, number>(); // `${month}|${member}` → count
  const bump = (member: string, n: number, counted = false) => {
    last.set(member, Math.max(last.get(member) ?? -Infinity, n));
    if (counted) return;
    const k = iso(n).slice(0, 7) + '|' + member;
    monthCount.set(k, (monthCount.get(k) ?? 0) + 1);
  };
  const publishedOn = new Map<number, ScheduleItem[]>();
  for (const i of published) {
    const n = num(i.publishedAt!);
    if (n < t0) bump(i.primaryMember, n);
    else publishedOn.set(n, [...(publishedOn.get(n) ?? []), i]);
  }

  // Days that went by with a name but no video count for that actor; a video published on such a day wins.
  const outOn = new Set(published.map(i => i.publishedAt!));
  const held = Object.entries(plan.heldDays ?? {}).filter(([d]) => d < today && !outOn.has(d));
  for (const [d, member] of held) bump(member, num(d));

  // Days given to someone by hand, from today on. A video that is already out on such a day wins.
  const fixed = new Map(Object.entries(plan.fixedDays ?? {}).map(([d, member]) => [num(d), member] as const).filter(([n]) => n >= t0 && !publishedOn.has(n)));
  /** Days between n and the actor's nearest fixed day (Infinity: none). */
  const near = (member: string, n: number) => Math.min(...[...fixed].filter(([, m]) => m === member).map(([d]) => Math.abs(d - n)));

  // Videos put on a day by hand: item id → day. Until then they let the others of their actor go first.
  const ownDay = new Map(Object.entries(plan.fixedReels ?? {}).map(([d, id]) => [id, num(d)] as const));
  const waits = (i: ScheduleItem, n: number) => (ownDay.get(i.id) ?? n) > n;

  // Queues of videos waiting for a day, per actor.
  const queue = new Map<string, ScheduleItem[]>();
  const pinnedToday: ScheduleItem[] = [];
  for (const i of reels.filter(isSchedulable)) {
    if (i.plannedPublishDate === today && !publishedOn.has(t0) && (fixed.get(t0) ?? i.primaryMember) === i.primaryMember) { pinnedToday.push(i); continue; }
    queue.set(i.primaryMember, [...(queue.get(i.primaryMember) ?? []), i]);
  }
  for (const list of queue.values()) list.sort((a, b) => (READY.indexOf(a.productionStatus) - READY.indexOf(b.productionStatus))
    || (a.plannedPublishDate ?? '9999').localeCompare(b.plannedPublishDate ?? '9999') || (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
  // Today stays with the actor of the most ready item dated today (the only one as a rule); these items go to the front of their actor's queue.
  pinnedToday.sort((a, b) => READY.indexOf(a.productionStatus) - READY.indexOf(b.productionStatus) || a.id.localeCompare(b.id));
  for (const i of [...pinnedToday].reverse()) queue.set(i.primaryMember, [i, ...(queue.get(i.primaryMember) ?? [])]);

  const monthTargets = new Map<string, Record<string, number>>();
  const coverOf = (month: string) => plan.freeDaysTo?.[month];
  const targetsOf = (month: string) => {
    if (!monthTargets.has(month)) {
      const norms = planForMonth(plan, month).members;
      // Whoever takes this month's free days gets exactly those days, so everyone else keeps theirs.
      const members = coverOf(month) ? { ...norms, [coverOf(month)!]: 0 } : norms;
      const free = daysIn(month + '-01') - Object.values(members).reduce((a, k) => a + k, 0);
      monthTargets.set(month, (members[FILLER] ?? 0) === 0 && free > 0 ? { ...members, [VACANT]: free } : members);
      // Days already gone that did not use an active actor's quota (posts of paused actors, extra posts) used up free ones.
      if (month === today.slice(0, 7)) {
        const quotaUsed = Object.entries(members).reduce((a, [m, k]) => a + Math.min(k, monthCount.get(month + '|' + m) ?? 0), 0);
        monthCount.set(month + '|' + VACANT, Math.max(0, Number(today.slice(8)) - 1 - quotaUsed));
        const coverLast = coverOf(month) && last.get(coverOf(month)!);
        if (coverLast) last.set(VACANT, coverLast);
      }
    }
    return monthTargets.get(month)!;
  };
  targetsOf(today.slice(0, 7)); // count the free days already used before today's own video is added below
  // Fixed days are in the month's count from the start: whoever has one does not get an extra day before it.
  for (const [n, member] of fixed) {
    const month = iso(n).slice(0, 7);
    for (const m of member === coverOf(month) ? [member, VACANT] : [member]) monthCount.set(month + '|' + m, (monthCount.get(month + '|' + m) ?? 0) + 1);
  }
  const interval = Math.max(1, plan.yuliaIntervalDays);
  const slots: DaySlot[] = [];
  let prev: string | null = null;
  // The day before today: who published then, so nobody goes twice in a row across the boundary.
  for (const i of published) if (num(i.publishedAt!) === t0 - 1) prev = i.primaryMember;
  for (const [d, member] of held) if (num(d) === t0 - 1) prev = member;

  const take = (member: string, date: string): DaySlot => {
    const q = queue.get(member) ?? [], n = num(date);
    const item = q.find(i => ownDay.get(i.id) === n) ?? q.find(i => !waits(i, n));
    if (item) q.splice(q.indexOf(item), 1);
    return { date, member, itemId: item?.id ?? null };
  };

  for (let n = t0; n < t0 + horizon; n++) {
    const date = iso(n);
    const month = date.slice(0, 7);
    const facts = publishedOn.get(n);
    if (facts?.length) {
      // Already out today (or a future date entered by mistake): the fact takes the day.
      for (const f of facts) bump(f.primaryMember, n);
      if (facts.some(f => f.primaryMember === coverOf(month))) bump(VACANT, n);
      slots.push({ date, member: facts[0].primaryMember, itemId: facts[0].id });
      prev = facts[0].primaryMember;
      continue;
    }
    const given = fixed.get(n) ?? (n === t0 ? pinnedToday[0]?.primaryMember : undefined);
    if (given) {
      slots.push(take(given, date));
      bump(given, n, fixed.has(n)); prev = given;
      if (given === coverOf(month)) bump(VACANT, n, fixed.has(n)); // that was one of the free days
      continue;
    }
    const targets = targetsOf(month);
    const used = (m: string) => monthCount.get(month + '|' + m) ?? 0;
    const left = (m: string) => (targets[m] ?? 0) - used(m);
    let member: string | undefined;
    const yLast = last.get(YULIA);
    if ((targets[YULIA] ?? 0) > 0 && left(YULIA) > 0 && prev !== YULIA && (yLast === undefined || n - yLast >= interval) && near(YULIA, n) >= interval) member = YULIA;
    if (!member) {
      const len = daysIn(date);
      const cand = Object.keys(targets).filter(m => m !== YULIA && (targets[m] ?? 0) > 0 && left(m) > 0).map(m => {
        // How far behind their even pace through the month the actor is (largest-remainder style), so quotas land evenly and nobody piles up at month end.
        const day = Number(date.slice(8));
        const since = n - (last.get(m) ?? n - Math.ceil(len / targets[m]));
        return { m, score: targets[m] * day / len - used(m), since };
      }).sort((a, b) => b.score - a.score || b.since - a.since || a.m.localeCompare(b.m));
      const toFixed = (m: string) => near(m === VACANT ? coverOf(month) ?? m : m, n);
      const gap = (m: string) => Math.min(n - (last.get(m) ?? -Infinity), toFixed(m));
      const open = (m: string) => m !== prev && toFixed(m) > 1;
      // Skipping today, the actor would have daysLeft - 1 days for the rest of the quota: does it still fit every SPACING days?
      const daysLeft = len - Number(date.slice(8)) + 1;
      const mustGo = (m: string) => left(m) > Math.floor((daysLeft - 2) / SPACING) + 1;
      member = (cand.find(c => open(c.m) && mustGo(c.m)) ?? cand.find(c => gap(c.m) >= SPACING) ?? cand.find(c => open(c.m)) ?? cand.find(c => c.m !== prev) ?? cand[0])?.m;
    }
    // All monthly targets are used up: Марк closes the day, or it stays free while he is paused (fallback: whoever has the most videos waiting).
    if (!member && VACANT in targets) member = VACANT;
    if (!member) member = (targets[FILLER] ?? 0) > 0 && prev !== FILLER && near(FILLER, n) > 1 ? FILLER
      : [...queue.entries()].filter(([m]) => m !== prev && near(m, n) > 1).sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? FILLER;
    const covered = member === VACANT && !!coverOf(month);
    if (covered) member = coverOf(month)!;
    slots.push(take(member, date));
    bump(member, n); if (covered) bump(VACANT, n);
    prev = member;
  }

  // Leftovers (actors with a paused plan, e.g. Александр): put them on the earliest empty slot (never Юля's or a fixed one) so they still get a day.
  const rest = [...queue.values()].flat();
  for (const item of rest) {
    // After the actor's own fixed days: those took their most ready videos, and videos keep that order. Not before the video's own day either.
    const from = Math.max(t0 + 1, ownDay.get(item.id) ?? 0, ...[...fixed].filter(([, m]) => m === item.primaryMember).map(([d]) => d + SPACING));
    const open = (s: DaySlot) => !s.itemId && num(s.date) >= from && !fixed.has(num(s.date));
    const free = slots.find(s => open(s) && (s.member === FILLER || s.member === VACANT)) ?? slots.find(s => open(s) && s.member !== YULIA);
    if (!free) continue;
    free.member = item.primaryMember; free.itemId = item.id;
  }
  return slots;
}

/**
 * How many days of the month each actor has in the calendar: what already went out plus the planned days still ahead
 * (free ones under VACANT). The one source for «План» in the members table and «Осталось», so they cannot differ from the calendar.
 */
export function calendarCounts(items: ScheduleItem[], month: string, today: string, plan: PlanSettings): Record<string, number> {
  const counts: Record<string, number> = {};
  const add = (m: string) => { counts[m] = (counts[m] ?? 0) + 1; };
  const out = new Set<string>();
  for (const i of items) if (i.type === 'reel' && i.productionStatus === 'published' && i.publishedAt?.startsWith(month)) { add(i.primaryMember); out.add(i.publishedAt); }
  for (const [d, m] of Object.entries(plan.heldDays ?? {})) if (d.startsWith(month) && d < today && !out.has(d)) { add(m); out.add(d); }
  const days = num(month + '-01') + daysIn(month + '-01') - num(today);
  if (days > 0) for (const s of publishPlan(items, today, plan, Math.max(120, days))) if (s.date.startsWith(month) && !out.has(s.date)) add(s.member);
  return counts;
}

/** Whose day it is, as last computed: `days` from `asOf` on, `held` for past days without a published video. Stored as JSON under DAY_SLOTS_KEY. */
export type DaySlots = { asOf: string; days: Record<string, string>; held: Record<string, string> };

export function parseDaySlots(value: string | null | undefined): DaySlots | null {
  try {
    const x = JSON.parse(value ?? '') as DaySlots | null;
    return x && typeof x.asOf === 'string' && x.days && typeof x.days === 'object' && x.held && typeof x.held === 'object' ? x : null;
  } catch { return null; }
}

/**
 * Past days that keep their actor's name: the stored ones, the days that ended since and the days Instagram showed to be empty (`empty`,
 * lib/instagram-days.ts). Free days (VACANT) belong to nobody and are not kept.
 */
export function heldDays(stored: DaySlots | null, items: ScheduleItem[], today: string, empty: Record<string, string> = {}): Record<string, string> {
  if (!stored) return empty;
  const out = new Set(items.filter(i => i.type === 'reel' && i.productionStatus === 'published' && i.publishedAt).map(i => i.publishedAt!));
  const ended = Object.entries(stored.days).filter(([d, m]) => d < today && m !== VACANT && !out.has(d));
  return { ...stored.held, ...Object.fromEntries(ended), ...empty };
}

/** The date each schedulable item should have, by item id. */
export function scheduledDates(items: ScheduleItem[], today: string, plan: PlanSettings): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of publishPlan(items, today, plan)) if (s.itemId) out.set(s.itemId, s.date);
  return out;
}

/** Changes needed to bring stored dates in line with the plan. */
export function resyncChanges(items: ScheduleItem[], today: string, plan: PlanSettings) {
  const dates = scheduledDates(items, today, plan);
  return items.filter(isSchedulable).flatMap(i => {
    const date = dates.get(i.id) ?? null;
    return date !== i.plannedPublishDate ? [{ id: i.id, revision: i.revision ?? 0, from: i.plannedPublishDate, date }] : [];
  });
}

/** YouTube has no rotation: the nearest day without another YouTube within 14 days. */
export function nextYoutubeDay(items: ScheduleItem[], today: string): string {
  const taken = items.filter(i => i.type === 'youtube' && i.productionStatus !== 'cancelled').map(i => i.publishedAt ?? i.plannedPublishDate).filter((d): d is string => !!d).map(num);
  for (let n = num(today) + 1; ; n++) if (!taken.some(t => Math.abs(t - n) < 14)) return iso(n);
}
