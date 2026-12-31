import assert from "node:assert/strict";
import { getSocialProvider, directAdapters, DirectSocialProvider, SocialError, linkedinAdapter, youtubeAdapter, type CredentialStore, type FetchLike, type ProviderCredentials, type PublishRequest } from "../src";

const NOW = new Date("2026-12-17T10:00:00Z");
const now = () => NOW;
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }
type Handler = (c: Call) => Response | Promise<Response>;

function mockFetch(handler: Handler) {
  const calls: Call[] = [];
  const fn: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const call: Call = { url, method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : init?.body };
    calls.push(call);
    return handler(call);
  };
  return { fn, calls };
}
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

class MemoryStore implements CredentialStore {
  rows = new Map<string, ProviderCredentials>();
  saves: { id: string; replace: boolean }[] = [];
  async load(id: string) { return this.rows.get(id) ?? null; }
  async save(id: string, c: ProviderCredentials, o: { replace: boolean }) { this.rows.set(id, c); this.saves.push({ id, replace: o.replace }); }
}

const creds = (over: Partial<ProviderCredentials> = {}): ProviderCredentials => ({ accessToken: "ACCESS-1", refreshToken: "REFRESH-1", expiresAt: minutes(60), scopes: ["x"], ...over });
const req = (over: Partial<PublishRequest> = {}): PublishRequest => ({ idempotencyKey: "post-1", providerAccountId: "acct-1", platform: "linkedin", caption: "Hello", media: [], options: {}, socialAccountId: "sa-1", ...over });

function direct(fetchFn: FetchLike, store = new MemoryStore()) {
  const env = { LINKEDIN_CLIENT_ID: "li-id", LINKEDIN_CLIENT_SECRET: "li-secret", GOOGLE_CLIENT_ID: "g-id", GOOGLE_CLIENT_SECRET: "g-secret" };
  const provider = getSocialProvider({ SOCIAL_PROVIDER: "direct", ...env }, { credentials: store, fetch: fetchFn, now });
  return { provider, store };
}

async function expectError(p: Promise<unknown>, code: string, retryable?: boolean) {
  try {
    await p;
    assert.fail("expected SocialError " + code);
  } catch (e) {
    assert.ok(e instanceof SocialError, "typed error, got " + String(e));
    assert.equal(e.code, code);
    if (retryable !== undefined) assert.equal(e.retryable, retryable);
    return e;
  }
}

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log("ok -", name);
}

async function main() {
  await test("only platforms with keys are set up; direct needs a credential store", async () => {
    assert.deepEqual(directAdapters({}).map((a) => a.platform), []);
    assert.deepEqual(directAdapters({ LINKEDIN_CLIENT_ID: "a", LINKEDIN_CLIENT_SECRET: "b" }).map((a) => a.platform), ["linkedin"]);
    assert.deepEqual(directAdapters({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" }).map((a) => a.platform), ["youtube"]);
    assert.throws(() => getSocialProvider({ SOCIAL_PROVIDER: "direct" }), /credential store/);
    const p = getSocialProvider({ SOCIAL_PROVIDER: "direct" }, { credentials: new MemoryStore() });
    assert.equal(p.name, "direct");
    await expectError(p.getConnectUrl({ state: "s", platform: "linkedin", redirectUri: "https://a/cb" }), "PLATFORM_REJECTED", false);
  });

  await test("connect links carry our app id, redirect address and the state; unsupported platforms are refused", async () => {
    const { provider } = direct(mockFetch(() => json({})).fn);
    const li = new URL(await provider.getConnectUrl({ state: "STATE", platform: "linkedin", redirectUri: "https://app/api/social/callback" }));
    assert.equal(li.hostname, "www.linkedin.com");
    assert.equal(li.searchParams.get("client_id"), "li-id");
    assert.equal(li.searchParams.get("state"), "STATE");
    assert.equal(li.searchParams.get("redirect_uri"), "https://app/api/social/callback");
    assert.match(li.searchParams.get("scope")!, /w_member_social/);
    const yt = new URL(await provider.getConnectUrl({ state: "STATE", platform: "youtube", redirectUri: "https://app/api/social/callback" }));
    assert.equal(yt.hostname, "accounts.google.com");
    assert.equal(yt.searchParams.get("access_type"), "offline");
    await expectError(provider.getConnectUrl({ state: "s", platform: "instagram", redirectUri: "https://a/cb" }), "PLATFORM_REJECTED");
  });

  await test("LinkedIn callback swaps the code for a login and names the profile", async () => {
    const m = mockFetch((c) => (c.url.includes("accessToken") ? json({ access_token: "AT", expires_in: 5184000, scope: "openid,profile,w_member_social" }) : json({ sub: "abc123", name: "Ada Lovelace", picture: "https://img/a.png" })));
    const { provider } = direct(m.fn);
    const [a] = await provider.accountsFromCallback({ params: { code: "CODE" }, brandId: "b", platform: "linkedin", redirectUri: "https://app/cb" });
    assert.equal(a!.providerAccountId, "abc123");
    assert.equal(a!.displayName, "Ada Lovelace");
    assert.equal(a!.credentials!.accessToken, "AT");
    assert.equal(a!.credentials!.refreshToken, null);
    assert.equal(a!.credentials!.expiresAt!.getTime(), NOW.getTime() + 5184000 * 1000);
    assert.deepEqual(a!.credentials!.scopes, ["openid", "profile", "w_member_social"]);
    assert.match(String(m.calls[0]!.body), /client_secret=li-secret/);
    assert.match(String(m.calls[0]!.body), /redirect_uri=https%3A%2F%2Fapp%2Fcb/);
    await expectError(provider.accountsFromCallback({ params: {}, brandId: "b", platform: "linkedin", redirectUri: "x" }), "PLATFORM_REJECTED");
  });

  await test("YouTube callback names the channel; a Google account without a channel is refused", async () => {
    const ok = mockFetch((c) => (c.url.includes("oauth2.googleapis.com") ? json({ access_token: "AT", refresh_token: "RT", expires_in: 3600 }) : json({ items: [{ id: "UC1", snippet: { title: "My channel", thumbnails: { default: { url: "https://i/y.png" } } } }] })));
    const [a] = await direct(ok.fn).provider.accountsFromCallback({ params: { code: "C" }, brandId: "b", platform: "youtube", redirectUri: "https://app/cb" });
    assert.equal(a!.providerAccountId, "UC1");
    assert.equal(a!.credentials!.refreshToken, "RT");
    const none = mockFetch((c) => (c.url.includes("oauth2.googleapis.com") ? json({ access_token: "AT", expires_in: 3600 }) : json({ items: [] })));
    await expectError(direct(none.fn).provider.accountsFromCallback({ params: { code: "C" }, brandId: "b", platform: "youtube", redirectUri: "x" }), "PLATFORM_REJECTED", false);
  });

  await test("LinkedIn text post: right author, version headers, returns the post link", async () => {
    const m = mockFetch(() => new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:99" } }));
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds());
    const r = await provider.publish(req({ caption: "Hello LinkedIn" }));
    assert.equal(r.providerPostId, "urn:li:share:99");
    assert.equal(r.url, "https://www.linkedin.com/feed/update/urn:li:share:99");
    const c = m.calls[0]!;
    assert.equal(c.url, "https://api.linkedin.com/rest/posts");
    assert.equal(c.headers["authorization"], "Bearer ACCESS-1");
    assert.equal(c.headers["linkedin-version"], "202611");
    const body = JSON.parse(String(c.body));
    assert.equal(body.author, "urn:li:person:acct-1");
    assert.equal(body.commentary, "Hello LinkedIn");
    assert.equal(body.content, undefined);
  });

  await test("LinkedIn image post uploads the picture first, then references it", async () => {
    const m = mockFetch((c) => {
      if (c.url.includes("initializeUpload")) return json({ value: { uploadUrl: "https://upload.li/u1", image: "urn:li:image:7" } });
      if (c.url === "https://upload.li/u1") return new Response(null, { status: 201 });
      if (c.url === "https://cdn/pic.png") return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:5" } });
    });
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds());
    await provider.publish(req({ media: [{ url: "https://cdn/pic.png", type: "image" }] }));
    const post = m.calls.find((c) => c.url.endsWith("/rest/posts"))!;
    assert.deepEqual(JSON.parse(String(post.body)).content, { media: { id: "urn:li:image:7" } });
    assert.ok(m.calls.some((c) => c.url === "https://upload.li/u1" && c.method === "PUT"));
  });

  /** LinkedIn as our code sees it, with a video and a PDF to upload. */
  const linkedinUploads = (status: (asked: number) => Response, over: (c: Call) => Response | undefined = () => undefined) => {
    let asked = 0;
    const m = mockFetch((c) => {
      const own = over(c);
      if (own) return own;
      if (c.url.startsWith("https://cdn/")) return new Response(new Uint8Array([1, 2, 3, 4, 5, 6]), { status: 200 });
      if (c.url.includes("videos?action=initializeUpload")) {
        return json({ value: { video: "urn:li:video:5", uploadToken: "tok", uploadInstructions: [{ uploadUrl: "https://up.li/1", firstByte: 0, lastByte: 3 }, { uploadUrl: "https://up.li/2", firstByte: 4, lastByte: 5 }] } });
      }
      if (c.url.includes("documents?action=initializeUpload")) return json({ value: { uploadUrl: "https://up.li/doc", document: "urn:li:document:8" } });
      if (c.url === "https://up.li/1") return new Response(null, { status: 200, headers: { etag: "part-1" } });
      if (c.url === "https://up.li/2") return new Response(null, { status: 200, headers: { etag: "part-2" } });
      if (c.url === "https://up.li/doc") return new Response(null, { status: 201 });
      if (c.method === "GET" && c.url.includes("/rest/")) return status(++asked);
      return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:7" } });
    });
    const waits: number[] = [];
    const adapter = linkedinAdapter({ clientId: "a", clientSecret: "b", apiVersion: "202611", fetch: m.fn, now, sleep: async (ms) => void waits.push(ms) });
    const publish = (type: "video" | "pdf", caption = "Quarterly report\nmore text") =>
      adapter.publish({ accessToken: "ACCESS-1", providerAccountId: "me", req: req({ caption, media: [{ url: `https://cdn/f.${type}`, type }] }) });
    const posted = () => m.calls.filter((c) => c.url === "https://api.linkedin.com/rest/posts");
    return { publish, calls: m.calls, posted, waits };
  };
  const ready = (asked: number) => json({ status: asked < 2 ? "PROCESSING" : "AVAILABLE" });

  await test("LinkedIn video: uploaded in the pieces LinkedIn asks for, posted once it is ready", async () => {
    const li = linkedinUploads(ready);
    await li.publish("video");
    const finalize = li.calls.find((c) => c.url.includes("finalizeUpload"))!;
    assert.deepEqual(JSON.parse(String(finalize.body)), { finalizeUploadRequest: { video: "urn:li:video:5", uploadToken: "tok", uploadedPartIds: ["part-1", "part-2"] } });
    assert.deepEqual(li.waits, [5000]);
    assert.ok(li.calls.some((c) => c.method === "GET" && c.url === "https://api.linkedin.com/rest/videos/urn%3Ali%3Avideo%3A5"));
    assert.deepEqual(JSON.parse(String(li.posted()[0]!.body)).content, { media: { id: "urn:li:video:5" } });
  });

  await test("LinkedIn PDF: uploaded with the login, titled from the first line of the post", async () => {
    const li = linkedinUploads(ready);
    await li.publish("pdf");
    assert.equal(li.calls.find((c) => c.url === "https://up.li/doc")!.headers["authorization"], "Bearer ACCESS-1");
    assert.deepEqual(JSON.parse(String(li.posted()[0]!.body)).content, { media: { id: "urn:li:document:8", title: "Quarterly report" } });
    const untitled = linkedinUploads(ready);
    await untitled.publish("pdf", "");
    assert.equal(JSON.parse(String(untitled.posted()[0]!.body)).content.media.title, "Document");
  });

  await test("LinkedIn: a failed or unfinished upload is never posted; a status we may not read does not block", async () => {
    const broken = linkedinUploads(() => json({ status: "PROCESSING_FAILED" }));
    await expectError(broken.publish("video"), "MEDIA_INVALID", false);
    assert.equal(broken.posted().length, 0);
    const slow = linkedinUploads(() => json({ status: "PROCESSING" }));
    await expectError(slow.publish("video"), "PROVIDER_DOWN", true);
    assert.equal(slow.posted().length, 0);
    const hidden = linkedinUploads(() => new Response("{}", { status: 403 }));
    await hidden.publish("pdf");
    assert.equal(hidden.posted().length, 1);
  });

  await test("LinkedIn takes a video or a PDF on its own", async () => {
    const { provider, store } = direct(mockFetch(() => json({})).fn);
    store.rows.set("sa-1", creds());
    await expectError(provider.publish(req({ media: [{ url: "https://cdn/v.mp4", type: "video" }, { url: "https://cdn/p.png", type: "image" }] })), "MEDIA_INVALID", false);
  });

  await test("an expiring login is refreshed first and the new one saved (Google keeps the old refresh token)", async () => {
    const m = mockFetch((c) => (c.url.includes("oauth2.googleapis.com/token") ? json({ access_token: "ACCESS-2", expires_in: 3600 }) : json({ items: [{ statistics: { viewCount: "120", likeCount: "7", commentCount: "2" } }] })));
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds({ expiresAt: minutes(1) })); // inside the 2-minute margin
    const metrics = await provider.getPostMetrics({ providerAccountId: "UC1", providerPostId: "vid1", platform: "youtube", socialAccountId: "sa-1" });
    assert.deepEqual(metrics, { impressions: null, reach: null, likes: 7, comments: 2, shares: null, saves: null, videoViews: 120, clicks: null });
    assert.equal(store.rows.get("sa-1")!.accessToken, "ACCESS-2");
    assert.equal(store.rows.get("sa-1")!.refreshToken, "REFRESH-1");
    assert.deepEqual(store.saves, [{ id: "sa-1", replace: false }]);
    assert.equal(m.calls.at(-1)!.headers["authorization"], "Bearer ACCESS-2");
  });

  await test("a rejected refresh means reconnect: AUTH_EXPIRED, not retryable; the daily check reports needs_reconnect", async () => {
    const m = mockFetch(() => json({ error: "invalid_grant" }, { status: 400 }));
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds({ expiresAt: minutes(-5) }));
    await expectError(provider.publish(req({ platform: "youtube", caption: "T", media: [{ url: "https://cdn/v.mp4", type: "video" }] })), "AUTH_EXPIRED", false);
    assert.deepEqual(await provider.checkAccount("UC1", { socialAccountId: "sa-1", platform: "youtube" }), { status: "needs_reconnect" });
  });

  await test("an expired login with no refresh token (LinkedIn standard apps) needs a reconnect", async () => {
    const { provider, store } = direct(mockFetch(() => json({})).fn);
    store.rows.set("sa-1", creds({ refreshToken: null, expiresAt: minutes(-1) }));
    await expectError(provider.publish(req()), "AUTH_EXPIRED", false);
  });

  await test("a token the platform kills early is refreshed once and the post is retried", async () => {
    let posts = 0;
    const m = mockFetch((c) => {
      if (c.url.includes("oauth2.googleapis.com/token")) return json({ access_token: "ACCESS-2", expires_in: 3600 });
      if (c.url.includes("channels?")) return c.headers["authorization"] === "Bearer ACCESS-2" ? json({ items: [] }) : new Response("{}", { status: 401 });
      posts++;
      return json({});
    });
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds());
    assert.deepEqual(await provider.checkAccount("UC1", { socialAccountId: "sa-1", platform: "youtube" }), { status: "active" });
    assert.equal(posts, 0);
    assert.equal(store.rows.get("sa-1")!.accessToken, "ACCESS-2");
  });

  await test("no login on file, or no account row given, never posts", async () => {
    const m = mockFetch(() => json({}));
    const { provider } = direct(m.fn);
    await expectError(provider.publish(req()), "AUTH_EXPIRED");
    await expectError(provider.publish(req({ socialAccountId: undefined })), "UNKNOWN");
    assert.equal(m.calls.length, 0);
  });

  await test("platform errors become typed errors; rate limits retry, rejections do not, an unknown outcome is not repeated; no token in messages", async () => {
    for (const [status, code, retry] of [[429, "RATE_LIMITED", true], [500, "UNKNOWN", false], [422, "PLATFORM_REJECTED", false], [403, "PLATFORM_REJECTED", false], [401, "AUTH_EXPIRED", false]] as const) {
      const { provider, store } = direct(mockFetch(() => new Response('{"detail":"ACCESS-1 leaked?"}', { status })).fn);
      store.rows.set("sa-1", creds({ refreshToken: null }));
      const e = await expectError(provider.publish(req()), code, retry);
      assert.ok(!e.message.includes("ACCESS-1"), "error text must not echo tokens");
    }
    const down = direct(mockFetch(() => { throw new Error("socket hang up"); }).fn);
    down.store.rows.set("sa-1", creds());
    // the dropped call is the one that publishes: it may have gone through, so it is not sent again
    await expectError(down.provider.publish(req()), "UNKNOWN", false);
    // an outage before anything is public is still worth retrying
    await expectError(down.provider.publish(req({ media: [{ url: "https://cdn/pic.png", type: "image" }] })), "PROVIDER_DOWN", true);
  });

  await test("YouTube upload: starts a resumable upload, streams the file, title is cut to 100, default public", async () => {
    const m = mockFetch((c) => {
      if (c.url === "https://cdn/v.mp4") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "video/mp4", "content-length": "4" } });
      if (c.url.includes("uploadType=resumable")) return new Response(null, { status: 200, headers: { location: "https://upload.yt/session1" } });
      if (c.url === "https://upload.yt/session1") return json({ id: "VID123" });
      return json({});
    });
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds());
    const long = "T".repeat(150);
    const r = await provider.publish(req({ platform: "youtube", providerAccountId: "UC1", caption: long, media: [{ url: "https://cdn/v.mp4", type: "video" }], options: { description: "About it" } }));
    assert.equal(r.providerPostId, "VID123");
    assert.equal(r.url, "https://www.youtube.com/watch?v=VID123");
    const start = JSON.parse(String(m.calls.find((c) => c.url.includes("uploadType=resumable"))!.body));
    assert.equal(start.snippet.title.length, 100);
    assert.equal(start.snippet.description, "About it");
    // without a description of its own, the whole post text is the description and its first line the title
    const whole = mockFetch((c) => (c.url.includes("uploadType") ? new Response(null, { status: 200, headers: { location: "https://upload.yt/s3" } }) : c.url === "https://cdn/v.mp4" ? new Response("x", { status: 200 }) : json({ id: "V3" })));
    const w = direct(whole.fn);
    w.store.rows.set("sa-1", creds());
    await w.provider.publish(req({ platform: "youtube", caption: "A <b> title\nEverything else", media: [{ url: "https://cdn/v.mp4", type: "video" }], madeWithAi: true }));
    const whole2 = JSON.parse(String(whole.calls.find((c) => c.url.includes("uploadType"))!.body));
    assert.equal(whole2.status.containsSyntheticMedia, true, "a video made with AI says so");
    const sent = whole2.snippet;
    assert.equal(sent.title, "A b title", "YouTube refuses angle brackets");
    assert.equal(sent.description, "A b title\nEverything else");
    assert.equal(start.status.privacyStatus, "public");
    assert.equal(start.status.selfDeclaredMadeForKids, false);
    assert.equal("containsSyntheticMedia" in start.status, false);
    assert.equal(m.calls.find((c) => c.url === "https://upload.yt/session1")!.method, "PUT");
    const priv = await (async () => {
      const m2 = mockFetch((c) => (c.url.includes("uploadType") ? new Response(null, { status: 200, headers: { location: "https://upload.yt/s2" } }) : c.url === "https://cdn/v.mp4" ? new Response("x", { status: 200 }) : json({ id: "V2" })));
      const d = direct(m2.fn);
      d.store.rows.set("sa-1", creds());
      await d.provider.publish(req({ platform: "youtube", caption: "t", media: [{ url: "https://cdn/v.mp4", type: "video" }], options: { privacyStatus: "private" } }));
      return JSON.parse(String(m2.calls.find((c) => c.url.includes("uploadType"))!.body)).status.privacyStatus;
    })();
    assert.equal(priv, "private");
  });

  await test("YouTube refuses anything but exactly one video; quota refusals are not retried today", async () => {
    const { provider, store } = direct(mockFetch((c) => (c.url === "https://cdn/v.mp4" ? new Response("x", { status: 200 }) : json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 }))).fn);
    store.rows.set("sa-1", creds());
    await expectError(provider.publish(req({ platform: "youtube", media: [] })), "MEDIA_INVALID", false);
    await expectError(provider.publish(req({ platform: "youtube", media: [{ url: "https://cdn/p.png", type: "image" }] })), "MEDIA_INVALID", false);
    const e = await expectError(provider.publish(req({ platform: "youtube", media: [{ url: "https://cdn/v.mp4", type: "video" }] })), "PLATFORM_REJECTED", false);
    assert.match(e.message, /tomorrow/);
  });

  await test("YouTube comments are listed and our own are marked", async () => {
    const m = mockFetch(() => json({ items: [
      { snippet: { topLevelComment: { id: "c1", snippet: { authorChannelId: { value: "UCfan" }, authorDisplayName: "Fan", textOriginal: "Love it", publishedAt: "2026-12-16T00:00:00Z" } } } },
      { snippet: { topLevelComment: { id: "c2", snippet: { authorChannelId: { value: "UC1" }, authorDisplayName: "Me", textOriginal: "Thanks", publishedAt: "2026-12-16T01:00:00Z" } } } },
      { snippet: { topLevelComment: { id: "bad" } } },
    ] }));
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds());
    const list = await provider.listComments({ providerAccountId: "UC1", providerPostId: "vid", platform: "youtube", socialAccountId: "sa-1" });
    assert.deepEqual(list.map((c) => [c.commentId, c.fromSelf]), [["c1", false], ["c2", true]]);
    // LinkedIn does not give comment access to standard apps: empty, not an error.
    assert.deepEqual(await provider.listComments({ providerAccountId: "a", providerPostId: "p", platform: "linkedin", socialAccountId: "sa-1" }), []);
    assert.equal(await provider.getPostMetrics({ providerAccountId: "a", providerPostId: "p", platform: "linkedin", socialAccountId: "sa-1" }), null);
  });

  await test("private and public replies are refused clearly on direct channels (nothing is sent)", async () => {
    const m = mockFetch(() => json({}));
    const { provider } = direct(m.fn);
    const a = { idempotencyKey: "k", providerAccountId: "a", platform: "youtube" as const, commentId: "c", message: "hi", socialAccountId: "sa-1" };
    await expectError(provider.sendDm(a), "PLATFORM_REJECTED", false);
    await expectError(provider.replyToComment(a), "PLATFORM_REJECTED", false);
    assert.equal(m.calls.length, 0);
  });

  await test("disconnecting revokes the login at the platform", async () => {
    const m = mockFetch(() => json({}));
    const { provider, store } = direct(m.fn);
    store.rows.set("sa-1", creds());
    await provider.revokeAccount!({ providerAccountId: "UC1", platform: "youtube", socialAccountId: "sa-1" });
    assert.match(m.calls[0]!.url, /oauth2\.googleapis\.com\/revoke/);
    assert.match(String(m.calls[0]!.body), /token=REFRESH-1/);
    await provider.revokeAccount!({ providerAccountId: "x", platform: "youtube", socialAccountId: "none" }); // nothing stored: no call
    assert.equal(m.calls.length, 1);
  });

  // keep the exported classes referenced so a rename shows up here
  assert.ok(DirectSocialProvider && linkedinAdapter && youtubeAdapter);
  console.log(`\n${passed} direct provider tests passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
