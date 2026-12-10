/** Pure rules for Trend Alerts shared by the screens, the API and the worker (safe in the browser). */

export const WATCH_FREQUENCIES = [30, 60, 120, 240, 720, 1440] as const;
export type WatchFrequency = (typeof WATCH_FREQUENCIES)[number];

/** Sources a watch can use. Google News and RSS work without any provider key. */
export const WATCH_SOURCES = ["Google News", "RSS", "Reddit", "Web", "YouTube"] as const;

const MIN_PER_MONTH = 30 * 24 * 60;

/**
 * The estimate shown BEFORE a watch is turned on. With free sources a check that finds nothing new costs nothing, and one
 * that finds new items costs about 1 credit: we assume 1 check in 3 finds something ("typical") and show every check
 * finding something as the worst case ("max"). Paid sources add `searchCredits` to EVERY check, because the search is
 * made whatever it finds. The monthly budget is the ceiling on both: the watch stops when it is reached.
 */
export function estimateWatchMonthlyCredits(a: { frequencyMinutes: number; budget: number; searchCredits?: number }): {
  checksPerMonth: number;
  typical: number;
  max: number;
  willStopAtBudget: boolean;
  searchCredits: number;
  /** How many days of normal use the budget covers (30 when it lasts the month). */
  budgetLastsDays: number;
} {
  const checks = Math.floor(MIN_PER_MONTH / a.frequencyMinutes);
  const search = Math.max(0, a.searchCredits ?? 0);
  const uncappedMax = checks * (search + 1);
  const uncappedTypical = checks * search + Math.ceil(checks / 3);
  return {
    checksPerMonth: checks,
    typical: Math.min(uncappedTypical, a.budget),
    max: Math.min(uncappedMax, a.budget),
    willStopAtBudget: uncappedMax > a.budget,
    searchCredits: search,
    budgetLastsDays: uncappedTypical > a.budget ? Math.max(1, Math.floor((a.budget / uncappedTypical) * 30)) : 30,
  };
}

/**
 * First line of defence for a Slack or webhook address: https only, no credentials, no obviously private or local host.
 * The worker checks again at send time by resolving the name (this cannot see DNS), so both layers are needed.
 */
export function isAcceptableWebhookUrl(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host.includes(":")) return false; // IPv6 literal
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return false;
  }
  return true;
}
