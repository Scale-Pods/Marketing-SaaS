import type { BoardTicket } from "./board";

/**
 * The planning views: Timeline, the task calendar, Workload and the team summary. All of them work on calendar days
 * written like 2026-12-28; "today" is the reader's own day and is given in.
 */

const DAY = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const written = (at: number) => new Date(at).toISOString().slice(0, 10);

export const addDays = (day: string, n: number): string => written(time(day) + n * DAY);
/** How many days from `a` to `b`; negative when `b` is earlier. */
export const daysFrom = (a: string, b: string): number => Math.round((time(b) - time(a)) / DAY);

/** `month` is written like 2026-12. */
export function addMonths(month: string, n: number): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

/** The weeks a month's calendar shows, Monday first, with the neighbouring months' days that complete them. */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  let day = addDays(first, -((new Date(time(first)).getUTCDay() + 6) % 7));
  const weeks: string[][] = [];
  do {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
    day = addDays(day, 7);
  } while (day.slice(0, 7) === month);
  return weeks;
}

/** The days a task covers. With only one of the two dates it is that day. */
export function taskSpan(t: Pick<BoardTicket, "startDate" | "dueDate">): { from: string; to: string } | null {
  const from = t.startDate ?? t.dueDate;
  return from ? { from, to: t.dueDate ?? from } : null;
}

/** The dates to save when a task is moved to be due on another day: it keeps how long it takes. */
export function movedDates(t: Pick<BoardTicket, "startDate" | "dueDate">, due: string): { startDate?: string; dueDate: string } {
  if (!t.startDate) return { dueDate: due };
  if (t.dueDate) return { startDate: addDays(t.startDate, daysFrom(t.dueDate, due)), dueDate: due };
  return t.startDate > due ? { startDate: due, dueDate: due } : { dueDate: due };
}

/** Where a task's bar sits in a window of `days` days starting at `from`, counted in days. */
export function timeBar(span: { from: string; to: string }, from: string, days: number): { left: number; width: number; cutStart: boolean; cutEnd: boolean } | "before" | "after" {
  const start = daysFrom(from, span.from);
  const end = daysFrom(from, span.to) + 1;
  if (end <= 0) return "before";
  if (start >= days) return "after";
  return { left: Math.max(0, start), width: Math.min(days, end) - Math.max(0, start), cutStart: start < 0, cutEnd: end > days };
}

export const DEADLINE_BUCKETS = { late: "Overdue", today: "Due today", week: "Due in 1–6 days", month: "Due in 7–29 days" } as const;
export type DeadlineBucket = keyof typeof DEADLINE_BUCKETS;

/** Open tasks by how soon they are due. Each falls in one place at most; the earliest come first. */
export function deadlineBuckets<T extends Pick<BoardTicket, "status" | "dueDate">>(tickets: readonly T[], today: string): Record<DeadlineBucket, T[]> {
  const out: Record<DeadlineBucket, T[]> = { late: [], today: [], week: [], month: [] };
  const open = tickets.filter((t) => t.status !== "done" && t.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  for (const t of open) {
    const days = daysFrom(today, t.dueDate!);
    if (days < 30) out[days < 0 ? "late" : days === 0 ? "today" : days < 7 ? "week" : "month"].push(t);
  }
  return out;
}

type Work = Pick<BoardTicket, "id" | "parentId" | "status" | "estimateMinutes" | "loggedMinutes">;

/**
 * The work left on each open task, in minutes: its estimate less the time logged. A task whose subtasks carry estimates
 * counts none of its own, so the same work is not counted twice.
 */
export function workLeft(tickets: readonly Work[]): Map<string, number> {
  const broken = new Set(tickets.filter((t) => t.parentId && t.estimateMinutes).map((t) => t.parentId!));
  return new Map(tickets.filter((t) => t.status !== "done" && !broken.has(t.id)).map((t) => [t.id, Math.max(0, (t.estimateMinutes ?? 0) - t.loggedMinutes)]));
}

/** Someone is overloaded past either of these. */
export const OVERLOAD_LATE = 3;
export const WEEK_HOURS = 40;

export interface PersonLoad {
  userId: string;
  open: number;
  late: number;
  today: number;
  /** Due today or in the six days after. */
  week: number;
  leftMinutes: number;
  /** Work left on what is overdue or due within seven days. */
  weekMinutes: number;
  /** In the period looked at. */
  loggedMinutes: number;
  done: number;
  /** Of those done, how many had a due date, and how many met it. */
  dated: number;
  onTime: number;
  /** Why they are overloaded, or null. */
  overloaded: string | null;
}

/**
 * What each person is carrying now, and how they delivered in the last `days` days. `localDay` turns a moment into the
 * reader's day. Anyone holding open work is shown, even if they are not among `personIds`.
 */
export function teamLoad(
  tickets: readonly BoardTicket[],
  time: readonly { userId: string | null; minutes: number; day: string }[],
  personIds: readonly string[],
  today: string,
  days: number,
  localDay: (moment: string) => string,
): { people: PersonLoad[]; unassigned: PersonLoad } {
  const since = addDays(today, 1 - days);
  const left = workLeft(tickets);
  const blank = (userId: string): PersonLoad => ({ userId, open: 0, late: 0, today: 0, week: 0, leftMinutes: 0, weekMinutes: 0, loggedMinutes: 0, done: 0, dated: 0, onTime: 0, overloaded: null });
  const people = new Map(personIds.map((id) => [id, blank(id)]));
  const unassigned = blank("");
  for (const t of tickets) {
    if (t.status === "done") {
      const who = t.assigneeId ? people.get(t.assigneeId) : undefined;
      const day = t.acceptedAt ? localDay(t.acceptedAt) : null;
      if (!who || !day || day < since) continue;
      who.done += 1;
      if (t.dueDate) {
        who.dated += 1;
        if (day <= t.dueDate) who.onTime += 1;
      }
      continue;
    }
    if (t.assigneeId && !people.has(t.assigneeId)) people.set(t.assigneeId, blank(t.assigneeId));
    const who = t.assigneeId ? people.get(t.assigneeId)! : unassigned;
    const minutes = left.get(t.id) ?? 0;
    const due = t.dueDate ? daysFrom(today, t.dueDate) : null;
    who.open += 1;
    who.leftMinutes += minutes;
    if (due === null) continue;
    if (due < 0) who.late += 1;
    if (due === 0) who.today += 1;
    if (due >= 0 && due < 7) who.week += 1;
    if (due < 7) who.weekMinutes += minutes;
  }
  for (const e of time) {
    const who = e.userId ? people.get(e.userId) : undefined;
    if (who && e.day >= since) who.loggedMinutes += e.minutes;
  }
  for (const p of people.values()) {
    p.overloaded = p.late >= OVERLOAD_LATE ? `${p.late} tasks overdue` : p.weekMinutes > WEEK_HOURS * 60 ? `${WEEK_HOURS}h+ of work due within 7 days` : null;
  }
  return { people: [...people.values()], unassigned };
}
