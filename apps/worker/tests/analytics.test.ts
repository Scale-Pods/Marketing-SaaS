import assert from "node:assert/strict";
import { FakeSocialProvider, socialError, type PostMetrics } from "@growth-os/social";
import { syncAccountAnalytics, type AnalyticsAccount, type AnalyticsPost, type AnalyticsStore, type MetricsRow } from "../src/analytics";

const errors: string[] = [];
const log = { info() {}, warn() {}, error(m: string) { errors.push(m); } };
const now = () => new Date("2026-11-30T12:00:00.000Z");

const account = (over: Partial<AnalyticsAccount> = {}): AnalyticsAccount => ({
  id: "acc1",
  org_id: "org1",
  brand_id: "brand1",
  provider: "fake",
  provider_account_id: "ok-1",
  platform: "instagram",
  status: "active",
  ...over,
});
const posts: AnalyticsPost[] = [1, 2, 3].map((n) => ({ id: `post${n}`, provider_post_id: `fake_${n}`, published_at: `2026-11-2${n}T10:00:00.000Z` }));

function world(opts: { acc?: AnalyticsAccount | null; running?: boolean; orgActive?: boolean; posts?: AnalyticsPost[]; saveFails?: boolean } = {}) {
  const saved = new Map<string, MetricsRow>();
  const finished: { ok: boolean; count: number; error: string | null }[] = [];
  const reconnect: string[] = [];
  const asked: { since: Date; limit: number }[] = [];
  const acc = opts.acc === undefined ? account() : opts.acc;
  const store: AnalyticsStore = {
    async loadAccount() {
      return acc ? { account: acc, syncRunning: opts.running ?? true, orgActive: opts.orgActive ?? true } : null;
    },
    async publishedPosts(_a, since, limit) {
      asked.push({ since, limit });
      return opts.posts ?? posts;
    },
    async saveMetrics(rows) {
      if (opts.saveFails) throw new Error("database is away");
      for (const r of rows) saved.set(`${r.org_id}:${r.provider_post_id}`, r);
    },
    async flagReconnect(id) {
      reconnect.push(id);
    },
    async finish(_id, ok, count, error) {
      finished.push({ ok, count, error });
    },
  };
  return { store, saved, finished, reconnect, asked };
}

const metrics: PostMetrics = { impressions: 1000, reach: 800, likes: 30, comments: 5, shares: 3, saves: 2, videoViews: null, clicks: 7 };

async function main() {
  // one row per published post, with engagement worked out from what the platform reported
  {
    const w = world();
    const provider = new FakeSocialProvider();
    provider.getPostMetrics = async () => metrics;
    await syncAccountAnalytics({ store: w.store, provider, now, log }, "acc1");
    assert.equal(w.saved.size, 3);
    const r = w.saved.get("org1:fake_1")!;
    assert.deepEqual(
      [r.org_id, r.brand_id, r.social_account_id, r.scheduled_post_id, r.platform, r.published_at, r.likes, r.engagement, r.engagement_rate, r.video_views, r.fetched_at],
      ["org1", "brand1", "acc1", "post1", "instagram", "2026-11-21T10:00:00.000Z", 30, 40, 0.05, null, "2026-11-30T12:00:00.000Z"],
    );
    assert.deepEqual(w.finished, [{ ok: true, count: 3, error: null }]);
    assert.equal(w.asked[0]!.since.toISOString(), "2026-09-01T12:00:00.000Z", "the last 90 days");
    assert.equal(w.asked[0]!.limit, 200);

    // running it again updates the same rows
    await syncAccountAnalytics({ store: w.store, provider, now, log }, "acc1");
    assert.equal(w.saved.size, 3);
  }

  // the fake provider gives steady numbers for a post, so a re-sync does not jump about
  {
    const provider = new FakeSocialProvider();
    const q = { providerAccountId: "ok-1", providerPostId: "fake_abc", platform: "instagram" as const };
    assert.deepEqual(await provider.getPostMetrics(q), await provider.getPostMetrics(q));
  }

  // a message for an account that was not claimed does nothing at all
  for (const opts of [{ running: false }, { acc: null }]) {
    const w = world(opts);
    await syncAccountAnalytics({ store: w.store, provider: new FakeSocialProvider(), now, log }, "acc1");
    assert.deepEqual([w.saved.size, w.finished.length, w.asked.length], [0, 0, 0]);
  }

  // re-checked at the time of running: suspended workspace, broken channel, another provider's channel
  for (const [opts, expected] of [
    [{ orgActive: false }, /not active/i],
    [{ acc: account({ status: "needs_reconnect" }) }, /reconnect/i],
    [{ acc: account({ provider: "someone-else" }) }, /different publishing service/i],
  ] as const) {
    const w = world(opts);
    await syncAccountAnalytics({ store: w.store, provider: new FakeSocialProvider(), now, log }, "acc1");
    assert.equal(w.saved.size, 0);
    assert.equal(w.finished.length, 1);
    assert.equal(w.finished[0]!.ok, false);
    assert.match(w.finished[0]!.error!, expected);
  }

  // expired login: flag the channel, stop, record why
  {
    const w = world({ acc: account({ provider_account_id: "expired-9" }) });
    await syncAccountAnalytics({ store: w.store, provider: new FakeSocialProvider(), now, log }, "acc1");
    assert.deepEqual(w.reconnect, ["acc1"]);
    assert.equal(w.finished[0]!.ok, false);
    assert.match(w.finished[0]!.error!, /expired/i);
    assert.equal(w.saved.size, 0);
  }

  // service down part way: keep what was read, stop asking, record a failure
  {
    const w = world();
    const provider = new FakeSocialProvider();
    let calls = 0;
    provider.getPostMetrics = async () => {
      if (++calls === 2) throw socialError("PROVIDER_DOWN");
      return metrics;
    };
    await syncAccountAnalytics({ store: w.store, provider, now, log }, "acc1");
    assert.equal(calls, 2, "no point asking again");
    assert.equal(w.saved.size, 1);
    assert.deepEqual([w.finished[0]!.ok, w.finished[0]!.count], [false, 1]);
    assert.match(w.finished[0]!.error!, /not responding/i);
    assert.deepEqual(w.reconnect, []);
  }

  // one post failing does not hide: the others are saved and the run is marked failed with the reason
  {
    const w = world();
    const provider = new FakeSocialProvider();
    provider.getPostMetrics = async (q) => {
      if (q.providerPostId === "fake_2") throw new Error("odd reply with a secret token");
      return metrics;
    };
    errors.length = 0;
    await syncAccountAnalytics({ store: w.store, provider, now, log }, "acc1");
    assert.equal(w.saved.size, 2);
    assert.deepEqual([w.finished[0]!.ok, w.finished[0]!.count], [false, 2]);
    assert.match(w.finished[0]!.error!, /1 of 3/);
    assert.ok(!w.finished[0]!.error!.includes("secret"), "internal text is logged, not shown to the customer");
    assert.ok(errors.length >= 1);
  }

  // a post the platform no longer has is skipped, keeping its last numbers
  {
    const w = world();
    const provider = new FakeSocialProvider();
    provider.getPostMetrics = async (q) => (q.providerPostId === "fake_3" ? null : metrics);
    await syncAccountAnalytics({ store: w.store, provider, now, log }, "acc1");
    assert.deepEqual(w.finished, [{ ok: true, count: 2, error: null }]);
  }

  // saving fails: still ends in "failed", never left running
  {
    const w = world({ saveFails: true });
    errors.length = 0;
    await syncAccountAnalytics({ store: w.store, provider: new FakeSocialProvider(), now, log }, "acc1");
    assert.equal(w.finished.length, 1);
    assert.equal(w.finished[0]!.ok, false);
    assert.ok(errors.length >= 1);
  }

  console.log("✓ analytics sync tests PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
