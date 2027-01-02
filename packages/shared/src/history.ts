/** Finding something made earlier: by its words, by when it was made, newest or oldest first. Pure rules. */

export const HISTORY_RANGES = ["any", "today", "week", "month", "custom"] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];
export const HISTORY_RANGE_LABEL: Record<HistoryRange, string> = { any: "Any time", today: "Today", week: "Last 7 days", month: "Last 30 days", custom: "Between dates" };

export interface HistoryEntry {
  id: string;
  title: string;
  /** When it was made or last used, ISO. */
  at: string;
  pinned?: boolean;
}

export interface HistoryFilter {
  words: string;
  range: HistoryRange;
  /** "2027-01-02" each, used when the range is "custom"; either may be empty. */
  from: string;
  to: string;
  oldestFirst: boolean;
}

export const NO_FILTER: HistoryFilter = { words: "", range: "any", from: "", to: "", oldestFirst: false };

/** The day on the person's own calendar, as "2027-01-02". */
export function dayOf(at: string | Date): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const daysBefore = (now: Date, days: number): string => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));

export function filterHistory<T extends HistoryEntry>(entries: readonly T[], f: HistoryFilter, now: Date = new Date()): T[] {
  const words = f.words.trim().toLowerCase();
  const first = f.range === "today" ? daysBefore(now, 0) : f.range === "week" ? daysBefore(now, 6) : f.range === "month" ? daysBefore(now, 29) : f.range === "custom" ? f.from : "";
  const last = f.range === "custom" ? f.to : "";
  return entries
    .filter((e) => {
      const day = dayOf(e.at);
      return (!words || e.title.toLowerCase().includes(words)) && (!first || day >= first) && (!last || day <= last);
    })
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (f.oldestFirst ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)));
}

/** The heading a row sits under: "Pinned", "Today", "Yesterday", or the date. */
export function historyGroup(e: HistoryEntry, now: Date = new Date()): string {
  if (e.pinned) return "Pinned";
  const day = dayOf(e.at);
  if (day === daysBefore(now, 0)) return "Today";
  if (day === daysBefore(now, 1)) return "Yesterday";
  return new Date(e.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
