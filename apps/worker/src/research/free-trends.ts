import type { RawTrendItem } from "@growth-os/ai";
import { asItem, isoDate, link, text } from "../apify/items";
import { buildGoogleNewsUrl, parseFeed } from "../alerts/feeds";
import { defaultFetchDeps, fetchRawText, type FetchDeps } from "../web-text";
import { termsFor } from "./apify-trends";
import type { TrendCollector } from "./collectors";

/** Sources that cost nothing to read: no key, no spend ceiling. */

/** Google News search as an RSS feed, the last two weeks. Worldwide English: a brand has no country setting yet. */
export function googleNewsTrendCollector(d: FetchDeps = defaultFetchDeps): TrendCollector {
  return {
    source: "Google News",
    async collect({ ctx, count, terms }) {
      const xml = await fetchRawText(buildGoogleNewsUrl({ keywords: termsFor(ctx, terms).slice(0, 3), excludes: [], region: "US", lookbackHours: 24 * 14 }), d);
      return parseFeed(xml, "Google News")
        .slice(0, count)
        .map<RawTrendItem>((m) => ({ source: "Google News", topic: m.title, url: m.url, meta: { published: m.publishedAt } }));
    },
  };
}

type Fetch = typeof fetch;

/** Hacker News stories through the public Algolia search: free, no key. Ranked by relevance to the brand's industry. */
export function hackerNewsTrendCollector(doFetch: Fetch = fetch): TrendCollector {
  return {
    source: "Hacker News",
    async collect({ ctx, count, terms }) {
      const q = termsFor(ctx, terms)[0]!;
      const u = new URL("https://hn.algolia.com/api/v1/search");
      u.searchParams.set("query", q);
      u.searchParams.set("tags", "story");
      u.searchParams.set("hitsPerPage", String(Math.max(1, Math.min(50, count))));
      const res = await doFetch(u, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`Hacker News search failed (${res.status}).`);
      const body = asItem(await res.json());
      const hits = Array.isArray(body.hits) ? body.hits.map(asItem) : [];
      return hits.flatMap<RawTrendItem>((h) => {
        const topic = text(h.title, 300);
        const id = typeof h.objectID === "string" && /^\d+$/.test(h.objectID) ? h.objectID : null;
        const url = link(h.url) ?? (id ? `https://news.ycombinator.com/item?id=${id}` : null);
        return topic && url ? [{ source: "Hacker News", topic, url, meta: { points: h.points ?? 0, comments: h.num_comments ?? 0, published: isoDate(h.created_at) } }] : [];
      });
    },
  };
}
