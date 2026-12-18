/**
 * The date filter on the Trends screen. "latest" means one scan (chosen by the caller, not a date range);
 * the others pool the signals of every scan inside a window.
 */
export const TREND_RANGES = ["latest", "7d", "30d", "all", "custom"] as const;
export type TrendRange = (typeof TREND_RANGES)[number];

/** How many signals one page of the Trends screen shows. */
export const TREND_PAGE_SIZE = 20;

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The window (ISO times, either may be absent) a range stands for. A custom range runs from the start of the
 * first day to the end of the last day, both in UTC; a missing end means "up to now". Returns null when a custom
 * range has no usable start, so the caller can say what to fix instead of showing everything.
 */
export function trendRangeBounds(range: TrendRange, opts: { from?: string; to?: string; now?: Date } = {}): { since?: string; until?: string } | null {
  const now = opts.now ?? new Date();
  if (range === "latest" || range === "all") return {};
  if (range === "7d" || range === "30d") return { since: new Date(now.getTime() - (range === "7d" ? 7 : 30) * DAY_MS).toISOString() };
  // custom
  if (!opts.from || !DATE.test(opts.from)) return null;
  const start = Date.parse(`${opts.from}T00:00:00.000Z`);
  if (Number.isNaN(start)) return null;
  const out: { since: string; until?: string } = { since: new Date(start).toISOString() };
  if (opts.to) {
    if (!DATE.test(opts.to)) return null;
    const end = Date.parse(`${opts.to}T23:59:59.999Z`);
    if (Number.isNaN(end) || end < start) return null;
    out.until = new Date(end).toISOString();
  }
  return out;
}
