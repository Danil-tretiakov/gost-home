import { isIsoDate, isUuid } from './content-values';
import { SHOOT_TEAM } from './shoot-team';

/** Monthly targets. Stored in app_settings under PLAN_SETTINGS_KEY; these are only the starting values from the brief. */
export type PlanSettings = {
  reelsPerMonth: number;
  youtubePerMonth: number;
  /** Reels per month by primary presenter. 0 means paused. */
  members: Record<string, number>;
  /** Months (YYYY-MM) with their own targets instead of `members`, e.g. December while the new norms start in January. */
  months?: Record<string, Record<string, number>>;
  /** Who takes the free days of a month (YYYY-MM → name), see VACANT in lib/publish-plan.ts. Their target in `months` counts these days too. */
  freeDaysTo?: Record<string, string>;
  /** Days Данил gave to an actor himself (YYYY-MM-DD → name). The rotation goes around them, see lib/publish-plan.ts. */
  fixedDays?: Record<string, string>;
  /** Reels Данил put on a day himself (YYYY-MM-DD → reel id): which of the actor's Reels goes out that day. Whose day it is stays with the rotation and `fixedDays`. */
  fixedReels?: Record<string, string>;
  /**
   * Past days that went by without a video card (date → whose day it was). Kept by lib/resync.ts under DAY_SLOTS_KEY and only added
   * here on reading; it is not a setting and parsePlanSettings drops it.
   */
  heldDays?: Record<string, string>;
  /** Approximate interval between Юля's publications, in calendar days. */
  yuliaIntervalDays: number;
};

export const PLAN_SETTINGS_KEY = 'plan';
export const DAY_SLOTS_KEY = 'day_slots';

export const DEFAULT_PLAN: PlanSettings = {
  reelsPerMonth: 30,
  youtubePerMonth: 2,
  members: { 'Юля': 10, 'Лиза': 10, 'Марк': 5, 'Андрей': 3, 'Лада': 2, 'Александр': 0 },
  yuliaIntervalDays: 3,
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NAMES = SHOOT_TEAM.map(m => m[0]);
const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Clean targets with every team member present, or null when a name or number is not acceptable. */
function parseMembers(input: unknown): Record<string, number> | null {
  if (!input || typeof input !== 'object') return null;
  const members: Record<string, number> = {};
  for (const [name, value] of Object.entries(input as Record<string, unknown>)) {
    if (!NAMES.includes(name) || !int(value, 0, 200)) return null;
    members[name] = value as number;
  }
  for (const name of NAMES) members[name] ??= 0;
  return members;
}

/** Returns a clean PlanSettings or null when the input is not acceptable. Unknown members are rejected. */
export function parsePlanSettings(input: unknown): PlanSettings | null {
  if (!input || typeof input !== 'object') return null;
  const x = input as Record<string, unknown>;
  if (!int(x.reelsPerMonth, 0, 200) || !int(x.youtubePerMonth, 0, 50) || !int(x.yuliaIntervalDays, 1, 15)) return null;
  const members = parseMembers(x.members);
  if (!members) return null;
  const months: Record<string, Record<string, number>> = {};
  if (x.months !== undefined) {
    if (!x.months || typeof x.months !== 'object') return null;
    for (const [month, value] of Object.entries(x.months as Record<string, unknown>)) {
      const own = parseMembers(value);
      if (!MONTH.test(month) || !own) return null;
      months[month] = own;
    }
  }
  const freeDaysTo: Record<string, string> = {};
  if (x.freeDaysTo !== undefined) {
    if (!x.freeDaysTo || typeof x.freeDaysTo !== 'object') return null;
    for (const [month, name] of Object.entries(x.freeDaysTo as Record<string, unknown>)) {
      if (!MONTH.test(month) || !NAMES.includes(name as string)) return null;
      freeDaysTo[month] = name as string;
    }
  }
  const fixedDays: Record<string, string> = {};
  if (x.fixedDays !== undefined) {
    if (!x.fixedDays || typeof x.fixedDays !== 'object') return null;
    for (const [day, name] of Object.entries(x.fixedDays as Record<string, unknown>)) {
      if (!isIsoDate(day) || !NAMES.includes(name as string)) return null;
      fixedDays[day] = name as string;
    }
  }
  const fixedReels: Record<string, string> = {};
  if (x.fixedReels !== undefined) {
    if (!x.fixedReels || typeof x.fixedReels !== 'object') return null;
    for (const [day, id] of Object.entries(x.fixedReels as Record<string, unknown>)) {
      if (!isIsoDate(day) || !isUuid(id) || Object.values(fixedReels).includes(id)) return null; // one day per Reels
      fixedReels[day] = id;
    }
  }
  return { reelsPerMonth: x.reelsPerMonth as number, youtubePerMonth: x.youtubePerMonth as number, yuliaIntervalDays: x.yuliaIntervalDays as number, members, ...(Object.keys(months).length ? { months } : {}), ...(Object.keys(freeDaysTo).length ? { freeDaysTo } : {}), ...(Object.keys(fixedDays).length ? { fixedDays } : {}), ...(Object.keys(fixedReels).length ? { fixedReels } : {}) };
}

export function mergePlan(stored: unknown): PlanSettings {
  return parsePlanSettings(stored) ?? DEFAULT_PLAN;
}

/** The plan with this month's own targets, if it has any. */
export const withMonthTargets = (plan: PlanSettings, month: string): PlanSettings => plan.months?.[month] ? { ...plan, members: plan.months[month] } : plan;

/**
 * The plan is set for a 30-day month, but a Reels goes out every calendar day (Данил, 3 Dec 2026: «считать по месяцам»).
 * For a given month the total equals its number of days; the difference (+1 in 31-day months, −1/−2 in February) goes to Марк.
 * With Марк paused (0) nobody takes the difference: those days are free and lib/publish-plan.ts shows them as VACANT.
 */
export function planForMonth(basePlan: PlanSettings, month: string): PlanSettings {
  const plan = withMonthTargets(basePlan, month);
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const sum = Object.values(plan.members).reduce((a, n) => a + n, 0);
  const diff = days - sum;
  if (!diff || !('Марк' in plan.members)) return plan;
  if (plan.members['Марк'] === 0) return { ...plan, reelsPerMonth: days };
  const mark = Math.max(0, plan.members['Марк'] + diff);
  return { ...plan, reelsPerMonth: plan.reelsPerMonth + (mark - plan.members['Марк']), members: { ...plan.members, 'Марк': mark } };
}
