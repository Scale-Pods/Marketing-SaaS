/**
 * Date rules for the publishing calendar. A "day key" is `YYYY-MM-DD` and a "month key" is `YYYY-MM`.
 * Posts are placed by the viewer's own local time; the grid itself is plain calendar arithmetic.
 */

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const utcKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface CalendarDay {
  key: string;
  day: number;
  inMonth: boolean;
}

/** The month asked for in the address bar, or `fallback` when it is missing or nonsense. */
export function parseMonthKey(value: string | null | undefined, fallback: string): string {
  return value && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) ? value : fallback;
}

const monthStart = (monthKey: string) => Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)) - 1, 1);

export function shiftMonth(monthKey: string, by: number): string {
  const first = new Date(monthStart(monthKey));
  first.setUTCMonth(first.getUTCMonth() + by);
  return utcKey(first.getTime()).slice(0, 7);
}

const gridStart = (monthKey: string) => {
  const first = monthStart(monthKey);
  return first - new Date(first).getUTCDay() * DAY_MS;
};

/** Six weeks starting on a Sunday, so the first and last weeks of a month are never cut off. */
export function monthGrid(monthKey: string): CalendarDay[] {
  const start = gridStart(monthKey);
  return Array.from({ length: 42 }, (_, i) => {
    const key = utcKey(start + i * DAY_MS);
    return { key, day: Number(key.slice(8, 10)), inMonth: key.startsWith(monthKey) };
  });
}

/** The span to load for a month's grid: a day wider on each side, which covers every time zone. */
export function gridRange(monthKey: string): { from: string; to: string } {
  const start = gridStart(monthKey);
  return { from: new Date(start - DAY_MS).toISOString(), to: new Date(start + 43 * DAY_MS).toISOString() };
}

export function isDayKey(value: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && utcKey(ms) === value;
}

/** The calendar date on this machine's clock (not UTC: a late evening post stays on its own day). */
export function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The moment a post sits on in the calendar, or null when it has no date (a draft, or taken off the schedule). */
export function postMoment(post: { status: string; scheduledFor: string | null; publishedAt: string | null; createdAt: string }): string | null {
  if (post.status === "published") return post.publishedAt ?? post.scheduledFor ?? post.createdAt;
  if (post.status === "scheduled" || post.status === "publishing") return post.scheduledFor;
  if (post.status === "failed") return post.scheduledFor ?? post.createdAt;
  return null;
}

/** The time offered when a post is added from a day: 10:00, or soon if that has passed today. Null if it is too late. */
export function suggestedTime(dayKey: string, now: Date): Date | null {
  if (dayKey < localDayKey(now)) return null;
  const [y, m, d] = dayKey.split("-").map(Number) as [number, number, number];
  const earliest = now.getTime() + 15 * 60_000;
  const morning = new Date(y, m - 1, d, 10, 0);
  if (morning.getTime() >= earliest) return morning;
  const soon = new Date(earliest);
  soon.setMinutes(Math.ceil(soon.getMinutes() / 15) * 15, 0, 0);
  return localDayKey(soon) === dayKey ? soon : null;
}
