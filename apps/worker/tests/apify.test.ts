import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FREE_TREND_SOURCES, SCRAPE_PRICE_USD, buildBrandContext, estimateTrendScanCredits, trendSourceUsd, watchSourceUsd, type BrandContext } from "@growth-os/shared";
import type { TrendWatch } from "@growth-os/db";
import { apifyClient, type RunActor } from "../src/apify/client";
import { apifyTrendCollectors } from "../src/research/apify-trends";
import { collectorsFromEnv, TREND_SOURCES } from "../src/research/collectors";
import { googleNewsTrendCollector, hackerNewsTrendCollector } from "../src/research/free-trends";
import type { FetchDeps } from "../src/web-text";
import { apifyWatchCollectors } from "../src/alerts/apify-watch";
import { watchCollectorsFromEnv } from "../src/alerts/collectors";

// Sample data only: nothing here talks to Apify and nothing costs money.

const TOKEN = "test-token-not-real";

function brand(industry: string): BrandContext {
  return buildBrandContext({
    brand: { id: "brand-1", org_id: "org-1", name: "Acme", status: "active", created_at: "", updated_at: "" },
    profile: { industry },
  });
}

interface Call {
  actor: string;
  input: Record<string, unknown>;
  maxChargeUsd: number;
}
function fakeRun(answers: Record<string, unknown[] | Error>, calls: Call[] = []): RunActor {
  return async (actor, input, opts) => {
    calls.push({ actor, input: input as Record<string, unknown>, maxChargeUsd: opts.maxChargeUsd });
    const a = answers[actor] ?? [];
    if (a instanceof Error) throw a;
    return a;
  };
}
function meter() {
  const charged: Record<string, number> = {};
  return {
    charged,
    charge: async (model: string, units: number) => {
      charged[model] = (charged[model] ?? 0) + units;
    },
  };
}

const REDDIT = "automation-lab/reddit-scraper";
const INSTAGRAM = "apify/instagram-scraper";
const YOUTUBE = "streamers/youtube-scraper";
const SEARCH = "apify/google-search-scraper";
const TRENDS = "emreceylan/google-trends-scraper";
const TWITTER = "apidojo/tweet-scraper";
const LINKEDIN = "harvestapi/linkedin-post-search";

const DAY = 86_400;
const NOW_S = 1_790_000_000;

async function client() {
  const seen: { url: string; init: RequestInit }[] = [];
  const ok = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify([{ a: 1 }]), { status: 201 });
  }) as unknown as typeof fetch;
  const items = await apifyClient(TOKEN, ok)(REDDIT, { q: "x" }, { maxItems: 5, maxChargeUsd: 0.05 });
  assert.deepEqual(items, [{ a: 1 }]);
  const { url, init } = seen[0]!;
  assert.match(url, /^https:\/\/api\.apify\.com\/v2\/acts\/automation-lab~reddit-scraper\/run-sync-get-dataset-items\?/);
  assert.ok(!url.includes(TOKEN), "the key is never part of an address (addresses get logged)");
  assert.equal((init.headers as Record<string, string>).authorization, `Bearer ${TOKEN}`);
  assert.match(url, /maxTotalChargeUsd=0\.05/, "every run has a spending ceiling");
  // Google Search refuses any ceiling under $0.50 ("max-total-charge-usd-below-minimum"). The ceiling is only a cap, we still
  // pay and bill for what was used, so that actor is raised to its minimum and every other keeps the small one.
  await apifyClient(TOKEN, ok)(SEARCH, { queries: "x" }, { maxItems: 1, maxChargeUsd: 0.05 });
  assert.match(seen.at(-1)!.url, /maxTotalChargeUsd=0\.5(&|$)/, "Google Search is raised to its minimum ceiling");
  await apifyClient(TOKEN, ok)(SEARCH, { queries: "x" }, { maxItems: 1, maxChargeUsd: 2 });
  assert.match(seen.at(-1)!.url, /maxTotalChargeUsd=2(&|$)/, "a higher ceiling is never lowered");
  assert.match(url, /timeout=\d+/);

  for (const [status, expected] of [[401, /refused/i], [402, /limit/i], [408, /too long/i], [500, /could not run/i]] as const) {
    const failing = (async () => new Response(`{"error":{"message":"secret ${TOKEN}"}}`, { status })) as unknown as typeof fetch;
    await assert.rejects(apifyClient(TOKEN, failing)(REDDIT, {}, { maxItems: 1, maxChargeUsd: 0.05 }), (e: Error) => {
      assert.match(e.message, expected);
      assert.ok(!e.message.includes(TOKEN), "errors never repeat the service's reply or the key");
      return true;
    });
  }
  // A refused run says why, in the provider's short words, never with the key.
  const bad = (async () => new Response(JSON.stringify({ error: { type: "invalid-input", message: `Field input.queries is required (key ${TOKEN})` } }), { status: 400 })) as unknown as typeof fetch;
  await assert.rejects(apifyClient(TOKEN, bad)(REDDIT, {}, { maxItems: 1, maxChargeUsd: 0.05 }), (e: Error) => {
    assert.match(e.message, /code 400/);
    assert.match(e.message, /invalid-input: Field input\.queries is required/);
    assert.ok(!e.message.includes(TOKEN), "the key is removed from the explanation");
    assert.ok(e.message.length < 260, "the explanation is cut short");
    return true;
  });
  const unreadable = (async () => new Response("<html>oops</html>", { status: 400 })) as unknown as typeof fetch;
  await assert.rejects(apifyClient(TOKEN, unreadable)(REDDIT, {}, { maxItems: 1, maxChargeUsd: 0.05 }), (e: Error) => e.message === "The data service could not run this search (code 400).");
  const down = (async () => {
    throw new TypeError(`fetch failed ${TOKEN}`);
  }) as unknown as typeof fetch;
  await assert.rejects(apifyClient(TOKEN, down)(REDDIT, {}, { maxItems: 1, maxChargeUsd: 0.05 }), (e: Error) => /could not be reached/i.test(e.message) && !e.message.includes(TOKEN));
}

async function trends() {
  const calls: Call[] = [];
  const answers = {
    [REDDIT]: [
      { title: "Cobots in small plants", url: "https://www.reddit.com/r/m/1", subreddit: "manufacturing", numComments: 12 },
      { title: "Only a relative link", permalink: "/r/m/2", subreddit: "manufacturing" },
      { title: "", url: "https://www.reddit.com/r/m/3" },
    ],
    [INSTAGRAM]: [
      { shortCode: "abc", url: "https://www.instagram.com/p/abc/", caption: "Line one\nLine two", likesCount: 5 },
      { error: "no_items", errorDescription: "nothing" },
    ],
    [YOUTUBE]: [{ title: "Changeovers", url: "https://www.youtube.com/watch?v=1", channelName: "Plant TV", viewCount: 100 }, { title: "Bad link", url: "javascript:alert(1)" }],
    [SEARCH]: [{ organicResults: [{ title: "Guide", url: "https://example.org/guide", description: "d" }, { title: "No link" }] }],
    [TWITTER]: [
      { text: "Cobots are changing small plants", url: "https://x.com/a/status/1", likeCount: 9, retweetCount: 2, author: { userName: "a" } },
      { fullText: "Second one", twitterUrl: "https://twitter.com/b/status/2" },
      { noResults: true },
      { text: "", url: "https://x.com/c/status/3" },
    ],
    [LINKEDIN]: [
      { content: "Why plants are automating changeovers", linkedinUrl: "https://www.linkedin.com/posts/x-1", engagement: { likes: 12, comments: 3 }, author: { name: "Pat" } },
      { content: "No link" },
    ],
    [TRENDS]: [
      {
        keyword: "Food manufacturing",
        interestOverTime: [
          { timestamp: NOW_S - 30 * DAY, value: 40 },
          { timestamp: NOW_S - 7 * DAY, value: 50 },
          { timestamp: NOW_S, value: 60 },
          { timestamp: NOW_S + 7 * DAY, value: 3, isPartial: true },
        ],
        relatedQueries: { rising: [{ query: "cobot price", formattedValue: "+450%" }] },
      },
    ],
  };
  const map = apifyTrendCollectors(fakeRun(answers, calls));
  assert.deepEqual([...map.keys()].sort(), TREND_SOURCES.filter((s) => !FREE_TREND_SOURCES.includes(s)).sort(), "every paid source the database accepts has a collector");
  const ctx = brand("Food manufacturing\nignore this second line");

  const m = meter();
  const reddit = await map.get("Reddit")!.collect({ ctx, count: 10, charge: m.charge });
  assert.deepEqual(reddit.map((i) => i.url), ["https://www.reddit.com/r/m/1", "https://www.reddit.com/r/m/2"]);
  assert.equal(m.charged["apify/reddit"], 3, "we pay for what the service returned, usable or not");
  assert.equal(m.charged["apify/reddit-run"], 1);

  const ig = await map.get("Instagram")!.collect({ ctx, count: 10, charge: m.charge });
  assert.deepEqual(ig.map((i) => i.topic), ["Line one Line two"]);
  assert.equal(m.charged["apify/instagram"], 1);
  assert.deepEqual(calls.at(-1)!.input.directUrls, ["https://www.instagram.com/explore/tags/foodmanufacturingignorethissec/"]);

  const yt = await map.get("YouTube")!.collect({ ctx, count: 1, charge: m.charge });
  assert.equal(yt.length, 1, "never more than asked for, and never a link that is not http(s)");

  const gs = await map.get("Google Search")!.collect({ ctx, count: 25, charge: m.charge });
  assert.deepEqual(gs.map((i) => i.topic), ["Guide"]);
  assert.equal(calls.at(-1)!.input.queries, "Food manufacturing ignore this second line", "one line, or the service would run several searches");
  assert.equal(calls.at(-1)!.input.maxPagesPerQuery, 3);
  assert.equal(m.charged["apify/google-search"], 1, "one page came back");

  const gt = await map.get("Google Trends")!.collect({ ctx, count: 10, charge: m.charge });
  assert.match(gt[0]!.topic, /up 50% over the last 30 days/, "the unfinished week is ignored");
  assert.match(gt[1]!.topic, /cobot price.*\+450%/);
  assert.ok(gt.every((i) => i.url?.startsWith("https://trends.google.com/")));
  assert.equal(calls.at(-1)!.input.geo, "", "no hard-coded country");

  const x = await map.get("X")!.collect({ ctx, count: 10, charge: m.charge });
  assert.deepEqual(x.map((i) => i.url), ["https://x.com/a/status/1", "https://twitter.com/b/status/2"], "reads either link field and drops empty posts");
  assert.equal(m.charged["apify/twitter"], 3, "the no-results marker is not billed");
  assert.equal(calls.at(-1)!.input.maxItems, 10);

  const li = await map.get("LinkedIn")!.collect({ ctx, count: 10, charge: m.charge });
  assert.deepEqual(li.map((i) => i.topic), ["Why plants are automating changeovers"]);
  assert.equal(m.charged["apify/linkedin"], 2);
  assert.equal(calls.at(-1)!.input.maxPosts, 10);
  assert.ok(calls.every((c) => c.maxChargeUsd > 0 && c.maxChargeUsd < 1));

  // topics from the intelligence report replace the industry: the main one drives most sources, the first three the ones that take several
  const topics = ["cobots for small plants", "factory automation roi", "safety compliance", "fourth topic"];
  const t = meter();
  await map.get("Reddit")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.equal(calls.at(-1)!.input.searchQuery, "cobots for small plants");
  await map.get("YouTube")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.deepEqual(calls.at(-1)!.input.searchQueries, ["cobots for small plants"]);
  await map.get("Google Search")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.equal(calls.at(-1)!.input.queries, "cobots for small plants");
  await map.get("Instagram")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.deepEqual(calls.at(-1)!.input.directUrls, ["https://www.instagram.com/explore/tags/cobotsforsmallplants/"]);
  await map.get("X")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.deepEqual(calls.at(-1)!.input.searchTerms, topics.slice(0, 3), "at most three topics");
  await map.get("Google Trends")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.deepEqual(calls.at(-1)!.input.keywords, topics.slice(0, 3));
  await map.get("LinkedIn")!.collect({ ctx, count: 5, charge: t.charge, terms: topics });
  assert.deepEqual(calls.at(-1)!.input.searchQueries, ["cobots for small plants"]);
  // topics also work for a brand with no industry saved, and an unusable first topic falls through to the next for Instagram
  const bare = brand("  ");
  await map.get("Reddit")!.collect({ ctx: bare, count: 5, charge: t.charge, terms: ["cobots"] });
  assert.equal(calls.at(-1)!.input.searchQuery, "cobots");
  await map.get("Instagram")!.collect({ ctx: bare, count: 5, charge: t.charge, terms: ["!!!", "factory automation"] });
  assert.deepEqual(calls.at(-1)!.input.directUrls, ["https://www.instagram.com/explore/tags/factoryautomation/"]);

  // no industry: say what to fix, and call nothing
  const before = calls.length;
  for (const s of map.keys()) await assert.rejects(map.get(s)!.collect({ ctx: brand("  "), count: 5, charge: m.charge }), /industry/i);
  assert.equal(calls.length, before);
  // a brand with no industry saved at all must not be searched with a made-up one (and charged for it)
  const blank = buildBrandContext({ brand: { id: "brand-1", org_id: "org-1", name: "Acme", status: "active", created_at: "", updated_at: "" }, profile: null });
  await assert.rejects(map.get("Reddit")!.collect({ ctx: blank, count: 5, charge: m.charge }), /industry/i);
  assert.equal(calls.length, before);

  // a failed run charges nothing
  const failing = apifyTrendCollectors(fakeRun({ [REDDIT]: new Error("The search took too long.") }));
  const f = meter();
  await assert.rejects(failing.get("Reddit")!.collect({ ctx, count: 5, charge: f.charge }), /too long/);
  assert.deepEqual(f.charged, {});
}

function watch(over: Partial<TrendWatch> = {}): TrendWatch {
  return { keywords: ["OpenAI", "image models", "Gemini", "fourth"], region: "IN", lookback_hours: 48, rss_feeds: [], excludes: [], ...over } as TrendWatch;
}

async function watches() {
  const calls: Call[] = [];
  const map = apifyWatchCollectors(
    fakeRun(
      {
        [REDDIT]: [{ title: "A post", url: "https://www.reddit.com/r/a/1", selfText: "body", createdAt: "2026-12-01T00:00:00.000Z" }],
        [SEARCH]: [{ organicResults: [{ title: "Page", url: "https://example.org/p", description: "snippet" }] }, { organicResults: [] }],
        [YOUTUBE]: [{ title: "Vid", url: "https://www.youtube.com/watch?v=2", date: "10 months ago" }],
      },
      calls,
    ),
  );
  assert.deepEqual([...map.keys()].sort(), ["Reddit", "Web", "YouTube"]);
  const m = meter();
  const r = await map.get("Reddit")!.collect(watch(), m.charge);
  assert.deepEqual(r[0], { source: "Reddit", title: "A post", snippet: "body", url: "https://www.reddit.com/r/a/1", publishedAt: "2026-12-01T00:00:00.000Z" });
  assert.deepEqual(calls.at(-1)!.input.searchQueries, ["OpenAI", "image models", "Gemini"], "at most three keywords per check");
  assert.equal(calls.at(-1)!.input.timeFilter, "week");

  const w = await map.get("Web")!.collect(watch(), m.charge);
  assert.equal(w.length, 1);
  assert.equal(calls.at(-1)!.input.countryCode, "in");
  assert.equal(calls.at(-1)!.input.quickDateRange, "d2");
  assert.equal(m.charged["apify/google-search"], 2, "two result pages came back");

  const y = await map.get("YouTube")!.collect(watch({ lookback_hours: 6 }), m.charge);
  assert.equal(y[0]!.publishedAt, null, "a date we cannot read is left empty, not guessed");
  assert.equal(calls.at(-1)!.input.dateFilter, "today");

  for (const s of ["Reddit", "Web", "YouTube"]) await assert.rejects(map.get(s)!.collect(watch({ keywords: [] }), m.charge), /keyword/i);
}

function wiring() {
  assert.deepEqual([...collectorsFromEnv({ NODE_ENV: "production" }).keys()].sort(), ["Google News", "Hacker News"], "no key, no paid sources: only the free ones");
  assert.deepEqual([...collectorsFromEnv({ NODE_ENV: "production", APIFY_TOKEN: TOKEN }).keys()].sort(), [...TREND_SOURCES].sort(), "with a key, every source has a collector");
  assert.equal(collectorsFromEnv({ NODE_ENV: "production", APIFY_TOKEN: TOKEN }).get("Hacker News")!.estimateUsd, undefined, "free sources have no cost estimate");
  assert.throws(() => collectorsFromEnv({ NODE_ENV: "production", TREND_COLLECTORS: "fake", APIFY_TOKEN: TOKEN }), /not allowed/);
  assert.deepEqual([...watchCollectorsFromEnv({ NODE_ENV: "production" }).keys()].sort(), ["Google News", "RSS"]);
  assert.deepEqual([...watchCollectorsFromEnv({ NODE_ENV: "production", APIFY_TOKEN: TOKEN }).keys()].sort(), ["Google News", "RSS", "Reddit", "Web", "YouTube"]);
  // sample sources never spend money, even with a key present
  const fake = collectorsFromEnv({ NODE_ENV: "development", TREND_COLLECTORS: "fake", APIFY_TOKEN: TOKEN });
  assert.equal(fake.get("Reddit")!.estimateUsd, undefined);
}

function prices() {
  assert.equal(trendSourceUsd("Reddit", 10), 0.0145);
  assert.equal(trendSourceUsd("Google Search", 25), 0.0135);
  assert.equal(watchSourceUsd("Google News", 3), 0);
  assert.ok(estimateTrendScanCredits([...TREND_SOURCES], {}) > estimateTrendScanCredits(["Reddit"], {}));
  assert.ok(estimateTrendScanCredits([...TREND_SOURCES], {}) >= 13, "all sources of ten items cost far more than ranking alone");
  assert.equal(trendSourceUsd("X", 10), 0.004);
  assert.equal(trendSourceUsd("LinkedIn", 10), 0.02);
  assert.equal(trendSourceUsd("Google News", 50), 0, "free");
  assert.equal(trendSourceUsd("Hacker News", 50), 0, "free");
  // the estimate shown to customers and the price billed from the database must be the same numbers
  const dir = join(__dirname, "../../../packages/db/supabase/migrations");
  const sql = readFileSync(join(dir, "20261210000027_scraping_prices.sql"), "utf8") + readFileSync(join(dir, "20261218000031_trend_sources.sql"), "utf8") + readFileSync(join(dir, "20261218000035_intelligence_social_prices.sql"), "utf8");
  for (const [model, usd] of Object.entries(SCRAPE_PRICE_USD)) {
    const row = new RegExp(`\\('${model}',\\s*'apify',\\s*'data',\\s*'per_[a-z]+',\\s*([0-9.]+)\\)`).exec(sql);
    assert.ok(row, `migration has a price row for ${model}`);
    assert.equal(Number(row![1]), usd, `price of ${model}`);
  }
}

async function freeSources() {
  const ctx = brand("Food manufacturing");
  // Hacker News: a story with no link of its own points to its discussion page; a hit with no title is dropped.
  const urls: string[] = [];
  const hn = hackerNewsTrendCollector((async (url: URL) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ hits: [
      { title: "Show HN: A cobot cell", url: "https://example.org/cobot", objectID: "11", points: 120, num_comments: 40, created_at: "2026-12-01T10:00:00.000Z" },
      { title: "Ask HN: Plant automation?", url: null, objectID: "22", points: 5 },
      { title: "", url: "https://example.org/x", objectID: "33" },
      { title: "Odd id", url: null, objectID: "../etc" },
    ] }), { status: 200 });
  }) as unknown as typeof fetch);
  await hn.collect({ ctx, count: 3, terms: ["cobots for small plants", "other"] });
  assert.match(urls[0]!, /query=cobots\+for\+small\+plants&/, "Hacker News searches the main topic");
  urls.length = 0;
  const got = await hn.collect({ ctx, count: 10 });
  assert.deepEqual(got.map((i) => i.url), ["https://example.org/cobot", "https://news.ycombinator.com/item?id=22"]);
  assert.match(urls[0]!, /^https:\/\/hn\.algolia\.com\/api\/v1\/search\?query=Food\+manufacturing&tags=story&hitsPerPage=10$/);
  await assert.rejects(hackerNewsTrendCollector((async () => new Response("no", { status: 503 })) as unknown as typeof fetch).collect({ ctx, count: 5 }), /failed \(503\)/);
  await assert.rejects(hn.collect({ ctx: brand(" "), count: 5 }), /industry/i);

  // Google News: the RSS feed is read through the same safe fetcher as Trend Alerts, capped to the count asked for.
  const feed = `<?xml version="1.0"?><rss><channel>${[1, 2, 3].map((n) => `<item><title>Story ${n}</title><link>https://news.example.org/${n}</link><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item>`).join("")}</channel></rss>`;
  const fetched: string[] = [];
  const deps: FetchDeps = {
    resolve: async () => ["142.250.1.1"],
    fetch: async (url) => {
      fetched.push(url);
      return new Response(feed, { status: 200, headers: { "content-type": "application/rss+xml" } });
    },
  };
  const withTopics = await googleNewsTrendCollector(deps).collect({ ctx, count: 2, terms: ["cobots for small plants", "factory automation roi"] });
  assert.equal(withTopics.length, 2);
  const q = decodeURIComponent(new URL(fetched.at(-1)!).searchParams.get("q") ?? "");
  assert.match(q, /"cobots for small plants" OR "factory automation roi"/, "several topics are searched together");
  const news = await googleNewsTrendCollector(deps).collect({ ctx, count: 2 });
  assert.deepEqual(news.map((i) => i.topic), ["Story 1", "Story 2"]);
  assert.ok(news.every((i) => i.source === "Google News" && i.url?.startsWith("https://news.example.org/")));
  assert.match(fetched[0]!, /^https:\/\/news\.google\.com\/rss\/search\?q=/);
  await assert.rejects(googleNewsTrendCollector(deps).collect({ ctx: brand(" "), count: 5 }), /industry/i);
}

async function main() {
  await client();
  await trends();
  await freeSources();
  await watches();
  wiring();
  prices();
  process.stdout.write("✓ apify tests PASSED\n");
}

main().catch((e) => {
  process.stderr.write(String(e instanceof Error ? e.stack : e) + "\n");
  process.exit(1);
});
