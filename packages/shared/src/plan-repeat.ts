/**
 * Making the next plan by itself: when it starts, when it is made and what it may cost. The database decides and does it
 * (plan_repeat_next); this is the same arithmetic for the screen, so what is shown is what happens. Pure rules.
 */
import { addDays } from "./planning";

export type RepeatScope = "week" | "month";
/** A plan is made this many days before it starts, so there is time to read and approve it. */
export const PLAN_REPEAT_LEAD_DAYS = 3;
/** The furthest away the first plan may start. */
export const PLAN_REPEAT_MAX_AHEAD_DAYS = 60;
export const PLAN_REPEAT_MAX_LIMIT = 100_000;

const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(at(d)) && key(at(d)) === d;

/** The start after this one: a week later, or the same day next month (the last day of a shorter month). */
export function nextPlanStart(scope: RepeatScope, start: string, startDay: number): string {
  if (scope === "week") return addDays(start, 7);
  const [y, m] = start.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return key(Date.UTC(y, m, Math.min(startDay, last)));
}

/** The day a plan is made: three days before it starts, or today when that has passed. */
export const planMadeOn = (start: string, today: string): string => (addDays(start, -PLAN_REPEAT_LEAD_DAYS) < today ? today : addDays(start, -PLAN_REPEAT_LEAD_DAYS));

/** The last day of a plan. */
export const planEnd = (start: string, scope: "day" | "week" | "month"): string => addDays(start, scope === "day" ? 0 : scope === "week" ? 6 : 29);

/** Why this first day cannot be used, or null. */
export function firstStartProblem(start: string, today: string): string | null {
  if (!isDay(start)) return "Choose the day the first plan starts.";
  if (start <= today) return "The first plan has to start tomorrow or later.";
  return start > addDays(today, PLAN_REPEAT_MAX_AHEAD_DAYS) ? `Choose a day within the next ${PLAN_REPEAT_MAX_AHEAD_DAYS} days.` : null;
}

/** The day after the plan that runs now, else next Monday or the first of next month. */
export function suggestedFirstStart(scope: RepeatScope, currentEnds: string | null, today: string): string {
  if (currentEnds && currentEnds >= today && !firstStartProblem(addDays(currentEnds, 1), today)) return addDays(currentEnds, 1);
  if (scope === "month") return nextPlanStart("month", today, 1);
  return addDays(today, ((8 - new Date(at(today)).getUTCDay()) % 7) || 7);
}

export interface RepeatPrice {
  about: number;
  /** The most one plan may take. The monthly limit cannot be lower, or nothing would ever be made. */
  most: number;
}
export const repeatPrice = (plan: { about: number; most: number }, trendCredits: number): RepeatPrice => ({ about: plan.about + trendCredits, most: plan.most + trendCredits });

/** A limit that lets every plan of a month be made at its usual price: up to five weeks start in one month. */
export const suggestedLimit = (scope: RepeatScope, p: RepeatPrice): number => p.about * (scope === "week" ? 4 : 0) + p.most;

export const repeatEvery = (scope: RepeatScope): string => (scope === "week" ? "every week" : "every month");
