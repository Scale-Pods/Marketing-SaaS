import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SOCIAL_PLATFORMS, SocialError, directAdapters, xAdapter, type FetchLike, type PublishRequest } from "../src/index";

interface Call { url: URL; method: string; body: unknown }

/** X as our code sees it. `over` replaces the answer for one call. */
function xApi(over: (c: Call) => Response | undefined = () => undefined, size = 10) {
  const calls: Call[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  let uploads = 0;
  const fetch: FetchLike = async (input, init) => {
    const call = { url: new URL(input), method: init?.method ?? "GET", body: init?.body as unknown };
    calls.push(call);
    const own = over(call);
    if (own) return own;
    if (call.url.hostname === "files.test") {
      return new Response(new Uint8Array(size), { headers: { "content-type": call.url.pathname.endsWith(".mp4") ? "video/mp4" : "image/jpeg" } });
    }
    if (call.url.pathname === "/2/tweets") return json({ data: { id: "900" } }, 201);
    if (call.url.pathname === "/2/media/upload/initialize") return json({ data: { id: "v1" } });
    if (call.url.pathname.endsWith("/append")) return new Response(null, { status: 204 });
    if (call.url.pathname.endsWith("/finalize")) return json({ data: { id: "v1" } });
    if (call.url.pathname === "/2/media/upload" && call.method === "POST") return json({ data: { id: `m${++uploads}` } });
    return json({}, 404);
  };
  const waits: number[] = [];
  const adapter = xAdapter({ clientId: "a", clientSecret: "b", fetch, sleep: async (ms) => void waits.push(ms) });
  return { adapter, calls, waits, to: (path: string) => calls.filter((c) => c.url.pathname === path) };
}

const req = (media: PublishRequest["media"], caption = "Hello X"): PublishRequest => ({ idempotencyKey: "p1", providerAccountId: "1", platform: "x", caption, media, options: {} });
const publish = (x: ReturnType<typeof xApi>, media: PublishRequest["media"], caption?: string) => x.adapter.publish({ accessToken: "t", providerAccountId: "1", req: req(media, caption) });
const image = { type: "image" as const, url: "https://files.test/a.jpg" };
const video = { type: "video" as const, url: "https://files.test/v.mp4" };
const code = (expected: string, retryable: boolean) => (e: unknown) => e instanceof SocialError && e.code === expected && e.retryable === retryable;

describe("X (Twitter) direct adapter registration", () => {
  it("includes x in SOCIAL_PLATFORMS", () => {
    assert.ok(SOCIAL_PLATFORMS.includes("x"));
  });

  it("registers x adapter when X_CLIENT_ID and X_CLIENT_SECRET are set", () => {
    const adapters = directAdapters({ X_CLIENT_ID: "x-id", X_CLIENT_SECRET: "x-secret" });
    assert.ok(adapters.some((a) => a.platform === "x"));
  });
});

describe("X publishing", () => {
  it("posts text and returns the link", async () => {
    const x = xApi();
    const r = await publish(x, []);
    assert.deepEqual(r, { providerPostId: "900", url: "https://x.com/i/web/status/900" });
    assert.deepEqual(JSON.parse(String(x.calls[0]!.body)), { text: "Hello X" });
  });

  it("uploads each picture in one request and attaches them in order", async () => {
    const x = xApi();
    await publish(x, [image, image]);
    const up = x.to("/2/media/upload");
    assert.equal(up.length, 2);
    assert.equal((up[0]!.body as FormData).get("media_category"), "tweet_image");
    assert.deepEqual(JSON.parse(String(x.to("/2/tweets")[0]!.body)).media, { media_ids: ["m1", "m2"] });
  });

  it("uploads a video in pieces, then waits for X to process it before posting", async () => {
    let asked = 0;
    const x = xApi((c) => {
      if (c.url.pathname.endsWith("/finalize")) return new Response(JSON.stringify({ data: { id: "v1", processing_info: { state: "pending", check_after_secs: 2 } } }));
      if (c.url.pathname === "/2/media/upload" && c.method === "GET") {
        return new Response(JSON.stringify({ data: { id: "v1", processing_info: ++asked < 2 ? { state: "in_progress", check_after_secs: 3 } : { state: "succeeded" } } }));
      }
      return undefined;
    }, 9 * 1024 * 1024);
    await publish(x, [video]);
    assert.deepEqual(JSON.parse(String(x.to("/2/media/upload/initialize")[0]!.body)), { media_type: "video/mp4", total_bytes: 9 * 1024 * 1024, media_category: "tweet_video" });
    const parts = x.to("/2/media/upload/v1/append").map((c) => c.body as FormData);
    assert.deepEqual(parts.map((f) => f.get("segment_index")), ["0", "1", "2"]);
    assert.equal(parts.reduce((n, f) => n + (f.get("media") as Blob).size, 0), 9 * 1024 * 1024);
    assert.deepEqual(x.waits, [2000, 3000]);
    assert.deepEqual(JSON.parse(String(x.to("/2/tweets")[0]!.body)).media, { media_ids: ["v1"] });
  });

  it("does not post when X cannot process the video, or is still working after a few minutes", async () => {
    const answer = (state: string) =>
      xApi((c) =>
        c.url.pathname.endsWith("/finalize") || (c.url.pathname === "/2/media/upload" && c.method === "GET")
          ? new Response(JSON.stringify({ data: { id: "v1", processing_info: { state, check_after_secs: 30 } } }))
          : undefined,
      );
    const broken = answer("failed");
    await assert.rejects(publish(broken, [video]), code("MEDIA_INVALID", false));
    assert.equal(broken.to("/2/tweets").length, 0);
    const slow = answer("in_progress");
    await assert.rejects(publish(slow, [video]), code("PROVIDER_DOWN", true));
    assert.equal(slow.to("/2/tweets").length, 0);
    assert.ok(slow.waits.reduce((a, b) => a + b, 0) <= 5 * 60_000, "well inside the ten minutes before a post is picked up again");
  });

  it("never retries the post itself when it may already be live", async () => {
    const tweet = (answer: () => Response) => xApi((c) => (c.url.pathname === "/2/tweets" ? answer() : undefined));
    await assert.rejects(publish(tweet(() => { throw new Error("socket hang up"); }), []), code("UNKNOWN", false));
    await assert.rejects(publish(tweet(() => new Response("{}", { status: 503 })), []), code("UNKNOWN", false));
    await assert.rejects(publish(tweet(() => new Response("{}", { status: 429 })), []), code("RATE_LIMITED", true));
    await assert.rejects(publish(tweet(() => new Response("{}", { status: 403 })), []), code("PLATFORM_REJECTED", false));
  });

  it("refuses a picture over 5 MB and mixes X cannot take, before anything is posted", async () => {
    const big = xApi(() => undefined, 6 * 1024 * 1024);
    await assert.rejects(publish(big, [image]), code("MEDIA_TOO_LARGE", false));
    assert.equal(big.to("/2/media/upload").length, 0);
    await assert.rejects(publish(xApi(), [image, video]), code("MEDIA_INVALID", false));
    await assert.rejects(publish(xApi(), [image, image, image, image, image]), code("MEDIA_INVALID", false));
  });
});
