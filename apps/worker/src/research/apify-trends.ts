import { trendSourceUsd, type BrandContext, type ChargeSource } from "@growth-os/shared";
import type { RawTrendItem } from "@growth-os/ai";
import type { RunActor } from "../apify/client";
import { ACTORS, asItem, ceiling, link, organicResults, redditLink, text, type Item } from "../apify/items";
import type { TrendCollector } from "./collectors";

/** What to search for comes from the brand, never from code. One line: a new line would mean a second search. */
export function query(ctx: BrandContext): string {
  const industry = text(ctx.industry, 100);
  if (!industry) throw new Error("Add your industry in the brand profile so we know what to search for.");
  return industry;
}

const free: ChargeSource = async () => {};

function collector(
  source: string,
  run: (args: { q: string; count: number; charge: ChargeSource; maxChargeUsd: number }) => Promise<RawTrendItem[]>,
): TrendCollector {
  return {
    source,
    estimateUsd: (count) => trendSourceUsd(source, count),
    async collect({ ctx, count, charge = free }) {
      const q = query(ctx);
      const items = await run({ q, count, charge, maxChargeUsd: ceiling(trendSourceUsd(source, count)) });
      return items.filter((i) => i.topic).slice(0, count);
    },
  };
}

const signal = (source: string, topic: string, url: string | null, meta: Record<string, unknown> = {}): RawTrendItem => ({ source, topic, url, meta });

const DAY = 86_400;

/** Change in search interest over the last `days`, from weekly points. The unfinished current period is ignored. */
function growth(points: unknown, days: number): number | null {
  if (!Array.isArray(points)) return null;
  const series = points
    .map(asItem)
    .filter((p) => !p.isPartial && typeof p.timestamp === "number" && typeof p.value === "number")
    .map((p) => ({ t: p.timestamp as number, v: p.value as number }))
    .sort((a, b) => a.t - b.t);
  const last = series.at(-1);
  if (!last || series.length < 2) return null;
  const target = last.t - days * DAY;
  const base = series.slice(0, -1).reduce((best, p) => (Math.abs(p.t - target) < Math.abs(best.t - target) ? p : best));
  return base.v === 0 ? null : Math.round(((last.v - base.v) / base.v) * 100);
}

const trendsPage = (term: string) => `https://trends.google.com/trends/explore?q=${encodeURIComponent(term)}&date=today%203-m`;

function fromGoogleTrends(items: unknown[], q: string): RawTrendItem[] {
  const out: RawTrendItem[] = [];
  for (const it of items.map(asItem)) {
    const keyword = text(it.keyword, 100) || q;
    const pct = growth(it.interestOverTime, 30);
    if (pct !== null) {
      const move = pct > 2 ? `up ${pct}%` : pct < -2 ? `down ${Math.abs(pct)}%` : "flat";
      out.push(signal("Google Trends", `Search interest in "${keyword}" is ${move} over the last 30 days`, trendsPage(keyword), { growth_percent: pct }));
    }
    const rising = asItem(it.relatedQueries).rising;
    for (const r of Array.isArray(rising) ? rising.map(asItem).slice(0, 20) : []) {
      const term = text(r.query, 150);
      if (!term) continue;
      const by = text(r.formattedValue, 20);
      out.push(signal("Google Trends", `Rising search: "${term}"${by ? ` (${by})` : ""}`, trendsPage(term)));
    }
  }
  return out;
}

export function apifyTrendCollectors(run: RunActor): Map<string, TrendCollector> {
  const list: TrendCollector[] = [
    collector("Reddit", async ({ q, count, charge, maxChargeUsd }) => {
      const got = await run(ACTORS.reddit, { searchQuery: q, maxPostsPerSource: count, sort: "relevance", timeFilter: "month" }, { maxItems: count, maxChargeUsd });
      await charge("apify/reddit-run", 1);
      await charge("apify/reddit", got.length);
      return got.map(asItem).flatMap((it: Item) => {
        const url = redditLink(it);
        return url ? [signal("Reddit", text(it.title), url, { subreddit: text(it.subreddit, 60), comments: it.numComments ?? 0 })] : [];
      });
    }),
    collector("Instagram", async ({ q, count, charge, maxChargeUsd }) => {
      const hashtag = q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 30);
      if (!hashtag) throw new Error("Your industry has no letters we can turn into a hashtag.");
      const got = await run(ACTORS.instagram, { resultsType: "posts", directUrls: [`https://www.instagram.com/explore/tags/${hashtag}/`], resultsLimit: count }, { maxItems: count, maxChargeUsd });
      const posts = got.map(asItem).filter((it) => !it.error);
      await charge("apify/instagram", posts.length);
      return posts.flatMap((it) => {
        const url = link(it.url);
        return url ? [signal("Instagram", text(it.caption, 200), url, { likes: it.likesCount ?? 0 })] : [];
      });
    }),
    collector("YouTube", async ({ q, count, charge, maxChargeUsd }) => {
      const got = await run(ACTORS.youtube, { searchQueries: [q], maxResults: count, maxResultsShorts: 0, maxResultStreams: 0 }, { maxItems: count, maxChargeUsd });
      const videos = got.map(asItem).filter((it) => !it.error);
      await charge("apify/youtube", videos.length);
      return videos.flatMap((it) => {
        const url = link(it.url);
        return url ? [signal("YouTube", text(it.title), url, { views: it.viewCount ?? 0, channel: text(it.channelName, 100) })] : [];
      });
    }),
    collector("Google Search", async ({ q, count, charge, maxChargeUsd }) => {
      const pages = Math.ceil(count / 10);
      const got = await run(ACTORS.googleSearch, { queries: q, maxPagesPerQuery: pages }, { maxItems: pages, maxChargeUsd });
      await charge("apify/google-search", got.length);
      return organicResults(got).flatMap((it) => {
        const url = link(it.url);
        return url ? [signal("Google Search", text(it.title), url, { description: text(it.description, 300) })] : [];
      });
    }),
    collector("TikTok", async ({ q, count, charge, maxChargeUsd }) => {
      const got = await run(ACTORS.tiktok, { searchQueries: [q], resultsPerPage: count, excludePinnedPosts: true }, { maxItems: count, maxChargeUsd });
      const videos = got.map(asItem).filter((it) => !it.error);
      await charge("apify/tiktok-run", 1);
      await charge("apify/tiktok", videos.length);
      return videos.flatMap((it) => {
        const url = link(it.webVideoUrl);
        const topic = text(it.text, 200);
        return url && topic ? [signal("TikTok", topic, url, { plays: it.playCount ?? 0, likes: it.diggCount ?? 0, author: text(asItem(it.authorMeta).name, 100) })] : [];
      });
    }),
    collector("X", async ({ q, count, charge, maxChargeUsd }) => {
      const got = await run(ACTORS.twitter, { searchTerms: [q], maxItems: count, sort: "Top" }, { maxItems: count, maxChargeUsd });
      // The actor can return a "no results" marker item: it has no tweet text, so it is dropped below and not billed.
      const posts = got.map(asItem).filter((it) => !it.error && !it.noResults);
      await charge("apify/twitter", posts.length);
      return posts.flatMap((it) => {
        const url = link(it.url) ?? link(it.twitterUrl);
        const topic = text(it.text ?? it.fullText, 280);
        return url && topic ? [signal("X", topic, url, { likes: it.likeCount ?? 0, retweets: it.retweetCount ?? 0, author: text(asItem(it.author).userName, 60) })] : [];
      });
    }),
    collector("LinkedIn", async ({ q, count, charge, maxChargeUsd }) => {
      const got = await run(ACTORS.linkedin, { searchQueries: [q], maxPosts: count, sortBy: "relevance", postedLimit: "month" }, { maxItems: count, maxChargeUsd });
      const posts = got.map(asItem).filter((it) => !it.error);
      await charge("apify/linkedin", posts.length);
      return posts.flatMap((it) => {
        const url = link(it.linkedinUrl) ?? link(it.url);
        const topic = text(it.content ?? it.text, 240);
        const engagement = asItem(it.engagement);
        return url && topic ? [signal("LinkedIn", topic, url, { likes: engagement.likes ?? 0, comments: engagement.comments ?? 0, author: text(asItem(it.author).name, 100) })] : [];
      });
    }),
    collector("Google Trends", async ({ q, charge, maxChargeUsd }) => {
      // Worldwide: a brand has no country setting yet, and none is assumed.
      const got = await run(ACTORS.googleTrends, { mode: "keywords", keywords: [q], geo: "", timeRange: "today 3-m", includeRelatedQueries: true }, { maxItems: 5, maxChargeUsd });
      await charge("apify/google-trends", 1);
      return fromGoogleTrends(got, q);
    }),
  ];
  return new Map(list.map((c) => [c.source, c]));
}
