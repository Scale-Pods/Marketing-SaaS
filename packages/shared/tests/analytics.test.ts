import assert from "node:assert/strict";
import { analyticsCsv, analyticsRange, engagementOf, engagementRate, summarizeAnalytics, type AnalyticsRow, bestPostingTimes } from "../src";

const row = (over: Partial<AnalyticsRow>): AnalyticsRow => ({
  id: "p1",
  title: "A post",
  platform: "instagram",
  publishedAt: "2026-11-10T09:00:00.000Z",
  impressions: null,
  reach: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
  videoViews: null,
  clicks: null,
  engagement: 0,
  engagementRate: null,
  ...over,
});

// engagement is the sum of what the platform did report; a missing number is not invented
assert.equal(engagementOf({ likes: 10, comments: 2, shares: 3, saves: 1 }), 16);
assert.equal(engagementOf({ likes: 10, comments: null, shares: null, saves: null }), 10);
assert.equal(engagementOf({ likes: null, comments: null, shares: null, saves: null }), 0);
assert.equal(engagementRate(50, 1000, 4000), 0.05, "per person reached when known");
assert.equal(engagementRate(50, null, 2000), 0.025, "otherwise per impression");
assert.equal(engagementRate(50, null, null), null, "no base, no rate");
assert.equal(engagementRate(50, 0, 0), null);

// no rows: the screen shows its empty state, not zeros dressed up as results
const empty = summarizeAnalytics([], "all");
assert.equal(empty.metrics, null);
assert.deepEqual([empty.byPlatform, empty.trend, empty.topPosts, empty.platforms], [[], [], [], []]);

const rows = [
  row({ id: "a", title: "Alpha", likes: 10, comments: 2, impressions: 500, engagement: 12, publishedAt: "2026-11-10T23:30:00.000Z" }),
  row({ id: "b", title: "Beta", platform: "youtube", likes: 40, comments: 5, impressions: 900, videoViews: 700, engagement: 45, publishedAt: "2026-11-08T10:00:00.000Z" }),
  row({ id: "c", title: "Gamma", likes: 1, reach: 80, engagement: 1, publishedAt: "2026-11-10T01:00:00.000Z" }),
];
const all = summarizeAnalytics(rows, "all");
assert.deepEqual(all.metrics, { totalEngagement: 58, likes: 51, comments: 7, views: 1280 }, "views: video views, else impressions, else reach");
assert.deepEqual(all.byPlatform, [{ platform: "youtube", engagement: 45 }, { platform: "instagram", engagement: 13 }], "biggest first");
assert.deepEqual(all.trend, [{ date: "2026-11-08", engagement: 45 }, { date: "2026-11-10", engagement: 13 }], "by the day the post went out, oldest first");
assert.deepEqual(all.topPosts.map((p) => p.id), ["b", "a", "c"]);
assert.deepEqual(all.platforms, ["instagram", "youtube"]);

// the channel filter applies to everything, while the list of channels stays complete
const ig = summarizeAnalytics(rows, "instagram");
assert.deepEqual(ig.metrics, { totalEngagement: 13, likes: 11, comments: 2, views: 580 });
assert.deepEqual(ig.byPlatform, [{ platform: "instagram", engagement: 13 }]);
assert.deepEqual(ig.topPosts.map((p) => p.id), ["a", "c"]);
assert.deepEqual(ig.platforms, ["instagram", "youtube"]);
assert.equal(summarizeAnalytics(rows, "x").metrics, null);

assert.equal(summarizeAnalytics(Array.from({ length: 15 }, (_, i) => row({ id: `p${i}`, engagement: i })), "all").topPosts.length, 10, "top ten");

// CSV: one line per post, quoted, and text that a spreadsheet would run as a formula is defused
const csv = analyticsCsv([row({ title: 'He said "go", then\nleft', likes: 3, engagement: 3 }), row({ title: "=HYPERLINK(\"http://evil\")" }), row({ title: "  @sum(1)" }), row({ title: "-2+3" })]);
const lines = csv.split("\r\n");
assert.equal(lines[0], "Published (UTC),Channel,Post,Impressions,Reach,Likes,Comments,Shares,Saves,Video views,Clicks,Engagement,Engagement rate");
assert.equal(lines[1], '2026-11-10T09:00:00.000Z,instagram,"He said ""go"", then left",,,3,,,,,,3,', "missing numbers stay blank");
assert.ok(lines[2]!.includes(`"'=HYPERLINK(""http://evil"")"`), lines[2]);
assert.ok(lines[3]!.includes(`"'  @sum(1)"`), lines[3]);
assert.ok(lines[4]!.includes(`"'-2+3"`), lines[4]);
assert.equal(lines.length, 5);

// date ranges, in whole UTC days
const now = new Date("2026-11-30T15:00:00.000Z");
assert.deepEqual(analyticsRange({ range: "7d" }, now), { range: "7d", from: "2026-11-24T00:00:00.000Z", to: "2026-11-30T23:59:59.999Z" });
assert.equal(analyticsRange({ range: "90d" }, now).from, "2026-09-02T00:00:00.000Z");
assert.equal(analyticsRange({}, now).range, "30d", "default");
assert.equal(analyticsRange({ range: "nonsense" }, now).range, "30d");
assert.deepEqual(analyticsRange({ range: "custom", from: "2026-10-01", to: "2026-10-15" }, now), { range: "custom", from: "2026-10-01T00:00:00.000Z", to: "2026-10-15T23:59:59.999Z" });
assert.equal(analyticsRange({ range: "custom", from: "2026-10-15", to: "2026-10-01" }, now).from, "2026-10-01T00:00:00.000Z", "swapped dates are put in order");
assert.equal(analyticsRange({ range: "custom", from: "2026-13-45", to: "2026-10-01" }, now).range, "30d", "an impossible date falls back");
assert.equal(analyticsRange({ range: "custom" }, now).range, "30d");

// ---- best time to post: worked out from the numbers, never guessed ----
const parts = (iso: string) => ({ day: new Date(iso).getUTCDay(), hour: new Date(iso).getUTCHours() });
const at = (platform: string, iso: string, engagement: number) => ({ platform, publishedAt: iso, engagement });
const posts = [
  // two strong posts on Tuesdays around 10, one lucky single on a Friday, weak ones elsewhere
  at("instagram", "2026-12-01T10:00:00Z", 100), at("instagram", "2026-12-08T11:00:00Z", 80), at("instagram", "2026-12-04T18:00:00Z", 500),
  at("instagram", "2026-12-02T09:00:00Z", 10), at("instagram", "2026-12-09T09:30:00Z", 20),
  at("linkedin", "2026-12-01T10:00:00Z", 5), at("linkedin", "2026-12-08T10:00:00Z", 5),
];
assert.deepEqual(bestPostingTimes(posts, parts), [{ platform: "instagram", day: 2, fromHour: 9, posts: 2, average: 90 }], "one lucky post does not make a best time; a channel with few posts is left out");
assert.deepEqual(bestPostingTimes([], parts), []);

console.log("✓ analytics tests PASSED");
