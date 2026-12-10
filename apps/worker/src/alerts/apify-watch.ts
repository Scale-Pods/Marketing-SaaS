import { WATCH_LIMITS, watchSourceUsd, type ChargeSource } from "@growth-os/shared";
import type { TrendWatch } from "@growth-os/db";
import type { RunActor } from "../apify/client";
import { ACTORS, asItem, ceiling, isoDate, link, organicResults, redditLink, text } from "../apify/items";
import type { RawMention } from "./pipeline";
import type { WatchCollector } from "./collectors";

const free: ChargeSource = async () => {};

function keywordsOf(w: TrendWatch): string[] {
  const list = w.keywords.map((k) => text(k, 100)).filter(Boolean).slice(0, WATCH_LIMITS.keywords);
  if (list.length === 0) throw new Error("Add at least one keyword to this watch.");
  return list;
}

function collector(source: string, run: (w: TrendWatch, keywords: string[], charge: ChargeSource, maxChargeUsd: number) => Promise<RawMention[]>): WatchCollector {
  const estimate = (w: TrendWatch) => watchSourceUsd(source, w.keywords.length);
  return {
    source,
    estimateUsd: estimate,
    async collect(w, charge = free) {
      const items = await run(w, keywordsOf(w), charge, ceiling(estimate(w)));
      return items.filter((i) => i.title && i.url);
    },
  };
}

const mention = (source: string, title: string, snippet: string, url: string | null, publishedAt: string | null): RawMention => ({
  source,
  title,
  snippet: snippet || null,
  url: url ?? "",
  publishedAt,
});

export function apifyWatchCollectors(run: RunActor): Map<string, WatchCollector> {
  const list: WatchCollector[] = [
    collector("Reddit", async (w, keywords, charge, maxChargeUsd) => {
      const per = Math.floor(WATCH_LIMITS.reddit / keywords.length);
      const got = await run(
        ACTORS.reddit,
        { searchQueries: keywords, maxPostsPerSource: per, sort: "new", timeFilter: w.lookback_hours <= 24 ? "day" : "week" },
        { maxItems: per * keywords.length, maxChargeUsd },
      );
      await charge("apify/reddit-run", 1);
      await charge("apify/reddit", got.length);
      return got.map(asItem).map((it) => mention("Reddit", text(it.title), text(it.selfText, 1000), redditLink(it), isoDate(it.createdAt)));
    }),
    collector("Web", async (w, keywords, charge, maxChargeUsd) => {
      const country = /^[A-Za-z]{2}$/.test(w.region) ? w.region.toLowerCase() : "";
      const got = await run(
        ACTORS.googleSearch,
        { queries: keywords.join("\n"), maxPagesPerQuery: 1, countryCode: country, quickDateRange: `d${Math.max(1, Math.ceil(w.lookback_hours / 24))}` },
        { maxItems: keywords.length, maxChargeUsd },
      );
      await charge("apify/google-search", got.length);
      return organicResults(got).map((it) => mention("Web", text(it.title), text(it.description, 1000), link(it.url), isoDate(it.date)));
    }),
    collector("YouTube", async (w, keywords, charge, maxChargeUsd) => {
      const per = Math.floor(WATCH_LIMITS.youtube / keywords.length);
      const got = await run(
        ACTORS.youtube,
        { searchQueries: keywords, maxResults: per, maxResultsShorts: 0, maxResultStreams: 0, dateFilter: w.lookback_hours <= 24 ? "today" : "week", sortingOrder: "date" },
        { maxItems: per * keywords.length, maxChargeUsd },
      );
      const videos = got.map(asItem).filter((it) => !it.error);
      await charge("apify/youtube", videos.length);
      return videos.map((it) => mention("YouTube", text(it.title), text(it.text, 1000), link(it.url), isoDate(it.date)));
    }),
  ];
  return new Map(list.map((c) => [c.source, c]));
}
