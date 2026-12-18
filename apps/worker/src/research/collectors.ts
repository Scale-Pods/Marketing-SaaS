import { TREND_SOURCES, type BrandContext, type ChargeSource } from "@growth-os/shared";
import type { RawTrendItem } from "@growth-os/ai";
import { apifyClient } from "../apify/client";
import { apifyTrendCollectors } from "./apify-trends";
import { googleNewsTrendCollector, hackerNewsTrendCollector } from "./free-trends";

/** One trend source (Reddit, YouTube, ...). Throws a readable error when it cannot be read: the scan keeps going without it. */
export interface TrendCollector {
  readonly source: string;
  /** What fetching `count` items will cost us. Absent for free sources. */
  estimateUsd?(count: number): number;
  /**
   * `terms` are what to search for, most important first (from the intelligence report). Without them a source falls back to
   * the brand's industry, and says so if there is none.
   */
  collect(args: { ctx: BrandContext; count: number; charge?: ChargeSource; terms?: string[] }): Promise<RawTrendItem[]>;
}

/** The sources the scan supports (same list the database accepts). */
export { TREND_SOURCES };

/**
 * Local-development collector: invents plausible, clearly labelled topics so the whole flow can be tried
 * without paying a scraping provider. Never enabled in production.
 */
export class FakeTrendCollector implements TrendCollector {
  constructor(readonly source: string) {}
  async collect({ ctx, count }: { ctx: BrandContext; count: number }): Promise<RawTrendItem[]> {
    const industry = ctx.industry || "your industry";
    const templates = [
      `How small teams in ${industry} are cutting costs with automation`,
      `Common mistakes beginners make in ${industry} and how to avoid them`,
      `What buyers in ${industry} ask about payback and return on investment`,
      `Safety and compliance changes that matter to ${industry}`,
      `Customer stories: teams switching to new ${industry} tools`,
    ];
    // The "sample" flag lives in meta so the topics read like real trends and can be ranked sensibly.
    return templates.slice(0, Math.min(count, templates.length)).map((topic, i) => ({
      source: this.source,
      topic,
      url: `https://example.com/sample/${encodeURIComponent(this.source)}/${i + 1}`,
      meta: { sample: true },
    }));
  }
}

/**
 * Collectors available in this environment: real ones when APIFY_TOKEN is set. Sample collectors (which cost nothing)
 * can be switched on outside production only, and win over the key so local work never spends money by accident.
 */
export function collectorsFromEnv(env: { NODE_ENV?: string; TREND_COLLECTORS?: string; APIFY_TOKEN?: string }): Map<string, TrendCollector> {
  if (env.TREND_COLLECTORS === "fake") {
    if (env.NODE_ENV === "production") throw new Error("TREND_COLLECTORS=fake is not allowed in production.");
    return new Map<string, TrendCollector>(TREND_SOURCES.map((s) => [s, new FakeTrendCollector(s)]));
  }
  // The free sources (Google News, Hacker News) need no key, so they are always there.
  const free = [googleNewsTrendCollector(), hackerNewsTrendCollector()];
  const paid = env.APIFY_TOKEN ? apifyTrendCollectors(apifyClient(env.APIFY_TOKEN)) : new Map<string, TrendCollector>();
  return new Map<string, TrendCollector>([...paid, ...free.map((c) => [c.source, c] as const)]);
}
