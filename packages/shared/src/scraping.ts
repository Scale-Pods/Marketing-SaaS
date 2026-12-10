/**
 * Paid public-data collection (Apify). Prices are what the provider charges US, per item, per page or per run.
 * The database table `ai_cost_table` is what is BILLED; these copies are for the estimate shown before a spend and for
 * the spending ceiling of each run. A test keeps both the same (see apps/worker/tests/apify.test.ts).
 * Public pay-per-event prices checked 2026-12-10 (free tier, the highest). Google Trends is free to rent, so its
 * figure is a cautious guess at platform usage until a real run measures it.
 */
import { CREDIT_DEFAULTS } from "./constants";
import { ESTIMATED_CREDITS } from "./queues";

export const SCRAPE_PRICE_USD = {
  "apify/reddit-run": 0.003,
  "apify/reddit": 0.00115,
  "apify/instagram": 0.0027,
  "apify/youtube": 0.004,
  "apify/google-search": 0.0045,
  "apify/google-trends": 0.005,
} as const;

export type ScrapeModel = keyof typeof SCRAPE_PRICE_USD;

/** Records what one source really returned, so it can be billed. */
export type ChargeSource = (model: ScrapeModel, units: number) => Promise<void>;

export const DEFAULT_TREND_COUNT = 10;
/** How much one Trend Alerts check fetches. Small on purpose: a watch can run every 30 minutes. */
export const WATCH_LIMITS = { keywords: 3, reddit: 10, youtube: 6, webPerKeyword: 10 } as const;

const usd = (n: number) => Math.round(n * 1e6) / 1e6;

/** What one trend source costs for `count` items. Unknown sources cost nothing. */
export function trendSourceUsd(source: string, count: number): number {
  const p = SCRAPE_PRICE_USD;
  switch (source) {
    case "Reddit":
      return usd(p["apify/reddit-run"] + count * p["apify/reddit"]);
    case "Instagram":
      return usd(count * p["apify/instagram"]);
    case "YouTube":
      return usd(count * p["apify/youtube"]);
    case "Google Search":
      return usd(Math.ceil(count / 10) * p["apify/google-search"]);
    case "Google Trends":
      return p["apify/google-trends"];
    default:
      return 0;
  }
}

/** What one Trend Alerts source costs per check. Google News and RSS are free. */
export function watchSourceUsd(source: string, keywordCount: number): number {
  const p = SCRAPE_PRICE_USD;
  const keywords = Math.max(1, Math.min(WATCH_LIMITS.keywords, keywordCount));
  switch (source) {
    case "Reddit":
      return usd(p["apify/reddit-run"] + WATCH_LIMITS.reddit * p["apify/reddit"]);
    case "YouTube":
      return usd(WATCH_LIMITS.youtube * p["apify/youtube"]);
    case "Web":
      return usd(keywords * p["apify/google-search"]);
    default:
      return 0;
  }
}

const toCredits = (amount: number) => (amount > 0 ? Math.ceil(usd(amount) * CREDIT_DEFAULTS.CREDITS_PER_USD) : 0);

/** The number shown before a trend scan: collecting from the chosen sources plus one ranking call. */
export function estimateTrendScanCredits(sources: readonly string[], counts: Record<string, number | undefined>): number {
  const collect = sources.reduce((sum, s) => sum + trendSourceUsd(s, counts[s] ?? DEFAULT_TREND_COUNT), 0);
  return (ESTIMATED_CREDITS["trends.scan"] ?? 1) + toCredits(collect);
}

/** The search cost of one Trend Alerts check, in credits (0 for a watch that only reads free sources). */
export function estimateWatchSearchCredits(sources: readonly string[], keywordCount: number): number {
  return toCredits(sources.reduce((sum, s) => sum + watchSourceUsd(s, keywordCount), 0));
}
