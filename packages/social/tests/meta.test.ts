import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  SocialError,
  checkMetaTokenHealth,
  computeAppSecretProof,
  facebookAdapter,
  instagramAdapter,
  listMetaInstagramAccounts,
  listMetaPages,
  type FetchLike,
} from "../src";

// Mocked Graph API only: nothing here talks to Meta.
const CFG = { appId: "APP", appSecret: "SECRET", configId: "CFG-FB", graphVersion: "v27.0" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockFetch(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const urls: string[] = [];
  const fn: FetchLike = async (url, init) => {
    urls.push(url);
    return handler(new URL(url), init);
  };
  return { fn, urls };
}

async function expectError(p: Promise<unknown>, code: string) {
  try {
    await p;
    assert.fail("expected SocialError " + code);
  } catch (e) {
    assert.ok(e instanceof SocialError, "typed error, got " + String(e));
    assert.equal(e.code, code);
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
  await test("login address carries the app, config, return address and state", async () => {
    const m = mockFetch(() => json({}));
    const url = new URL(facebookAdapter({ ...CFG, fetch: m.fn }).connectUrl({ state: "ST", redirectUri: "https://app.example/api/social/callback" }));
    assert.equal(url.origin + url.pathname, "https://www.facebook.com/v27.0/dialog/oauth");
    assert.equal(url.searchParams.get("client_id"), "APP");
    assert.equal(url.searchParams.get("config_id"), "CFG-FB");
    assert.equal(url.searchParams.get("state"), "ST");
    assert.equal(url.searchParams.get("redirect_uri"), "https://app.example/api/social/callback");
    assert.ok(!url.toString().includes("SECRET"), "the app secret never goes in the browser address");
  });

  await test("the signed proof is the HMAC-SHA256 of the token with the app secret", async () => {
    assert.equal(computeAppSecretProof("token", "secret"), createHmac("sha256", "secret").update("token").digest("hex"));
    assert.notEqual(computeAppSecretProof("token", "secret"), computeAppSecretProof("token2", "secret"));
  });

  await test("connect: exchanges the code, then a long-lived token, checks permissions, returns a pending placeholder", async () => {
    const m = mockFetch((url, init) => {
      if (url.pathname.endsWith("/oauth/access_token")) {
        const body = String(init?.body);
        return json({ access_token: body.includes("fb_exchange_token") ? "LONG" : "SHORT" });
      }
      if (url.pathname.endsWith("/me/permissions")) {
        assert.equal(url.searchParams.get("access_token"), "LONG");
        return json({ data: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"].map((permission) => ({ permission, status: "granted" })) });
      }
      return json({}, 404);
    });
    const r = await facebookAdapter({ ...CFG, fetch: m.fn }).connect({ code: "CODE", redirectUri: "https://app.example/api/social/callback" });
    assert.equal(r.account.providerAccountId, "__pending__");
    assert.equal(r.tokens.accessToken, "LONG");
    assert.equal(r.tokens.expiresAt, null);
  });

  await test("connect: refuses to continue on a short-lived login when the long-lived exchange fails", async () => {
    const m = mockFetch((url, init) => {
      if (url.pathname.endsWith("/oauth/access_token")) {
        return String(init?.body).includes("fb_exchange_token") ? json({ error: { code: 1 } }, 400) : json({ access_token: "SHORT" });
      }
      return json({}, 404);
    });
    await expectError(facebookAdapter({ ...CFG, fetch: m.fn }).connect({ code: "CODE", redirectUri: "https://app.example/cb" }), "PLATFORM_REJECTED");
  });

  await test("connect: a missing permission is rejected", async () => {
    const m = mockFetch((url, init) => {
      if (url.pathname.endsWith("/oauth/access_token")) return json({ access_token: String(init?.body).includes("fb_exchange_token") ? "LONG" : "SHORT" });
      if (url.pathname.endsWith("/me/permissions")) return json({ data: [{ permission: "pages_show_list", status: "granted" }, { permission: "pages_manage_posts", status: "declined" }] });
      return json({}, 404);
    });
    await expectError(facebookAdapter({ ...CFG, fetch: m.fn }).connect({ code: "CODE", redirectUri: "https://app.example/cb" }), "PLATFORM_REJECTED");
  });

  await test("errors never contain tokens, codes or the app secret", async () => {
    const m = mockFetch(() => json({ error: { message: "bad token SHORT-SECRET-VALUE" } }, 400));
    const e = await expectError(facebookAdapter({ ...CFG, fetch: m.fn }).connect({ code: "THE-CODE", redirectUri: "https://app.example/cb" }), "PLATFORM_REJECTED");
    for (const secret of ["THE-CODE", "SECRET", "SHORT-SECRET-VALUE"]) assert.ok(!e.message.includes(secret), "message leaked " + secret);
  });

  await test("a refused code exchange keeps Meta's own reason for the log, with nothing secret in it", async () => {
    const reply = { error: { code: 1, error_subcode: 36008, type: "OAuthException", message: "Error validating client secret. See https://x.example/a?access_token=EAAB1234567890abcdefgh for SECRET" } };
    for (const adapter of [facebookAdapter, instagramAdapter]) {
      const m = mockFetch(() => json(reply, 400));
      const e = await expectError(adapter({ ...CFG, fetch: m.fn }).connect({ code: "THE-CODE", redirectUri: "https://app.example/cb" }), "PLATFORM_REJECTED");
      assert.ok(e.detail);
      assert.match(e.detail, /HTTP 400, code 1, subcode 36008, OAuthException: Error validating client secret/);
      for (const secret of ["EAAB1234567890abcdefgh", "SECRET", "https://"]) assert.ok(!e.detail.includes(secret), "detail leaked " + secret);
      assert.ok(!e.message.includes("validating"), "the customer is not shown Meta's internal wording");
    }
  });

  await test("listPages: only Pages the login may create content on, and the proof is sent", async () => {
    const m = mockFetch((url) => {
      assert.equal(url.searchParams.get("appsecret_proof"), computeAppSecretProof("USER", "SECRET"));
      return json({
        data: [
          { id: "1", name: "Can post", category: "Shop", access_token: "PT1", tasks: ["CREATE_CONTENT", "ANALYZE"] },
          { id: "2", name: "Read only", access_token: "PT2", tasks: ["ANALYZE"] },
          { id: "3", name: "No token", tasks: ["CREATE_CONTENT"] },
        ],
      });
    });
    const r = await listMetaPages({ fetch: m.fn, graphVersion: "v27.0", appSecret: "SECRET", userToken: "USER" });
    assert.deepEqual(r.pages.map((p) => p.id), ["1"]);
    assert.equal(r.pages[0]!.accessToken, "PT1");
  });

  await test("listPages: explains an empty account, and a Page list with nothing postable", async () => {
    const none = await listMetaPages({ fetch: mockFetch(() => json({ data: [] })).fn, graphVersion: "v27.0", appSecret: "S", userToken: "U" });
    assert.equal(none.reason, "no_pages");
    const readOnly = await listMetaPages({ fetch: mockFetch(() => json({ data: [{ id: "1", name: "x", access_token: "T", tasks: ["ANALYZE"] }] })).fn, graphVersion: "v27.0", appSecret: "S", userToken: "U" });
    assert.equal(readOnly.reason, "no_content_task");
  });

  await test("listPages: follows next pages, but only on Meta's own address", async () => {
    let calls = 0;
    const m = mockFetch((url) => {
      calls++;
      if (url.host !== "graph.facebook.com") assert.fail("a foreign address was fetched: " + url.host);
      if (calls === 1) return json({ data: [{ id: "1", name: "A", access_token: "T1", tasks: ["CREATE_CONTENT"] }], paging: { next: "https://graph.facebook.com/v27.0/me/accounts?after=X" } });
      if (calls === 2) return json({ data: [{ id: "2", name: "B", access_token: "T2", tasks: ["CREATE_CONTENT"] }], paging: { next: "https://evil.example/steal?token=1" } });
      return json({ data: [] });
    });
    const r = await listMetaPages({ fetch: m.fn, graphVersion: "v27.0", appSecret: "S", userToken: "U" });
    assert.deepEqual(r.pages.map((p) => p.id), ["1", "2"]);
    assert.equal(calls, 2, "the foreign next link was not followed");
  });

  await test("listPages: an invalid login is AUTH_EXPIRED", async () => {
    await expectError(listMetaPages({ fetch: mockFetch(() => json({ error: { code: 190 } }, 400)).fn, graphVersion: "v27.0", appSecret: "S", userToken: "U" }), "AUTH_EXPIRED");
  });

  await test("Instagram accounts: lists them and looks up a missing username", async () => {
    const m = mockFetch((url) => {
      if (url.pathname.endsWith("/me/assigned_instagram_accounts")) return json({ data: [{ id: "10", username: "brand" }, { id: "11" }] });
      if (url.pathname.endsWith("/11")) return json({ id: "11", username: "other" });
      return json({}, 404);
    });
    const r = await listMetaInstagramAccounts({ fetch: m.fn, graphVersion: "v27.0", appSecret: "S", systemUserToken: "U" });
    assert.deepEqual(r.accounts, [{ id: "10", username: "brand" }, { id: "11", username: "other" }]);
    const none = await listMetaInstagramAccounts({ fetch: mockFetch(() => json({ data: [] })).fn, graphVersion: "v27.0", appSecret: "S", systemUserToken: "U" });
    assert.equal(none.reason, "no_accounts");
  });

  await test("health check: only documented invalid-token answers count as expired", async () => {
    const base = { graphVersion: "v27.0", appId: "A", appSecret: "S", platform: "facebook" as const, accessToken: "T", providerAccountId: "1" };
    assert.deepEqual(await checkMetaTokenHealth({ ...base, fetch: mockFetch(() => json({ data: { is_valid: true } })).fn }), { ok: true });
    assert.deepEqual(await checkMetaTokenHealth({ ...base, fetch: mockFetch(() => json({ data: { is_valid: false } })).fn }), { ok: false, transient: false });
    assert.deepEqual(await checkMetaTokenHealth({ ...base, fetch: mockFetch(() => json({ error: { code: 190 } }, 400)).fn }), { ok: false, transient: false });
    // Outages and rate limits must never flag a working channel.
    assert.deepEqual(await checkMetaTokenHealth({ ...base, fetch: mockFetch(() => json({}, 503)).fn }), { ok: false, transient: true });
    assert.deepEqual(await checkMetaTokenHealth({ ...base, fetch: mockFetch(() => json({}, 429)).fn }), { ok: false, transient: true });
    assert.deepEqual(await checkMetaTokenHealth({ ...base, fetch: (async () => { throw new Error("network down"); }) as FetchLike }), { ok: false, transient: true });
  });

  await test("the adapter check maps results to channel status and errors", async () => {
    const ok = facebookAdapter({ ...CFG, fetch: mockFetch(() => json({ data: { is_valid: true } })).fn });
    assert.equal(await ok.check!({ accessToken: "T", providerAccountId: "1" } as never), "active");
    const bad = facebookAdapter({ ...CFG, fetch: mockFetch(() => json({ data: { is_valid: false } })).fn });
    await expectError(bad.check!({ accessToken: "T", providerAccountId: "1" } as never), "AUTH_EXPIRED");
    const down = instagramAdapter({ ...CFG, configId: "CFG-IG", fetch: mockFetch(() => json({}, 500)).fn });
    await expectError(down.check!({ accessToken: "T", providerAccountId: "1" } as never), "PROVIDER_DOWN");
  });

  // ---- publishing ------------------------------------------------------------------------------------------
  const post = (over: Record<string, unknown> = {}) => ({ accessToken: "PAGE", providerAccountId: "1", req: { caption: "hello", media: [], options: {}, ...over } }) as never;
  const image = { type: "image", url: "https://cdn/i.jpg" };
  const video = { type: "video", url: "https://cdn/v.mp4" };
  const PROOF = computeAppSecretProof("PAGE", "SECRET");
  const noWait = async () => {};
  const facebook = (fetch: FetchLike) => facebookAdapter({ ...CFG, fetch, sleep: noWait });
  const instagram = (fetch: FetchLike) => instagramAdapter({ ...CFG, configId: "CFG-IG", fetch, sleep: noWait });

  function recorder(reply: (path: string, fields: URLSearchParams) => Response) {
    const calls: { path: string; fields: URLSearchParams }[] = [];
    const m = mockFetch((url, init) => {
      const fields = init?.method === "POST" ? new URLSearchParams(String(init.body)) : url.searchParams;
      calls.push({ path: url.pathname.replace("/v27.0/", ""), fields });
      return reply(url.pathname.replace("/v27.0/", ""), fields);
    });
    return { fetch: m.fn, calls };
  }

  await test("Facebook: text, one photo, several photos and a video each go to the right place, signed", async () => {
    let n = 0;
    const r = recorder(() => json({ id: `ID${++n}` }));
    assert.equal((await facebook(r.fetch).publish(post())).providerPostId, "ID1");
    await facebook(r.fetch).publish(post({ media: [image] }));
    await facebook(r.fetch).publish(post({ media: [image, image] }));
    await facebook(r.fetch).publish(post({ media: [video] }));
    assert.deepEqual(r.calls.map((c) => c.path), ["1/feed", "1/photos", "1/photos", "1/photos", "1/feed", "1/videos"]);
    assert.ok(r.calls.every((c) => c.fields.get("appsecret_proof") === PROOF), "every call is signed");
    assert.equal(r.calls[2]!.fields.get("published"), "false");
    assert.match(r.calls[4]!.fields.get("attached_media")!, /ID3.*ID4/);
  });

  await test("Facebook: busy or broken is retried, a dead login asks to reconnect, a refusal is final", async () => {
    const cases = [
      [429, { code: 4 }, "RATE_LIMITED", true],
      [400, { code: 32 }, "RATE_LIMITED", true],
      [400, { code: 190 }, "AUTH_EXPIRED", false],
      [400, { code: 100, message: "bad caption" }, "PLATFORM_REJECTED", false],
      [403, { code: 200 }, "PLATFORM_REJECTED", false],
    ] as const;
    for (const [status, error, code, retryable] of cases) {
      const e = await expectError(facebook(mockFetch(() => json({ error }, status)).fn).publish(post()), code);
      assert.equal(e.retryable, retryable, code);
      assert.match(e.detail!, new RegExp(`HTTP ${status}`), "the reason is kept for the log");
    }
    // before anything is visible, a server error is safe to try again
    const early = await expectError(facebook(mockFetch(() => json({ error: { code: 2 } }, 500)).fn).publish(post({ media: [image, image] })), "PROVIDER_DOWN");
    assert.equal(early.retryable, true);
  });

  await test("a post that may already be live is never sent twice", async () => {
    const dropped = mockFetch(() => {
      throw new Error("socket closed");
    }).fn;
    for (const reply of [dropped, mockFetch(() => json({ error: { code: 2 } }, 500)).fn, mockFetch(() => json({})).fn]) {
      for (const over of [{}, { media: [image] }, { media: [video] }]) {
        const e = await expectError(facebook(reply).publish(post(over)), "UNKNOWN");
        assert.equal(e.retryable, false);
      }
    }
    const atGoLive = mockFetch((url) => {
      if (url.pathname.endsWith("/media_publish")) throw new Error("socket closed");
      return json(url.pathname.endsWith("/media") ? { id: "C1" } : { status_code: "FINISHED" });
    });
    await expectError(instagram(atGoLive.fn).publish(post({ media: [image] })), "UNKNOWN");
  });

  await test("Instagram: a post made with AI says so once, on the post itself; others say nothing", async () => {
    const labels = async (over: Record<string, unknown>) => {
      const r = recorder((path) => json(path.startsWith("1/media") ? { id: "C1" } : { status_code: "FINISHED" }));
      await instagram(r.fetch).publish(post(over));
      return r.calls.filter((c) => c.path === "1/media").map((c) => c.fields.get("is_ai_generated"));
    };
    assert.deepEqual(await labels({ media: [image], madeWithAi: true }), ["true"]);
    assert.deepEqual(await labels({ media: [video], madeWithAi: true }), ["true"]);
    assert.deepEqual(await labels({ media: [image, image], madeWithAi: true }), [null, null, "true"], "not on the pictures of a carousel");
    assert.deepEqual(await labels({ media: [image] }), [null]);
  });

  await test("Instagram: waits minutes for a video, then publishes; every call is signed", async () => {
    let checks = 0;
    const r = recorder((path) => (path === "1/media" ? json({ id: "C1" }) : path === "1/media_publish" ? json({ id: "P1" }) : json({ status_code: ++checks < 40 ? "IN_PROGRESS" : "FINISHED" })));
    assert.equal((await instagram(r.fetch).publish(post({ media: [video] }))).providerPostId, "P1");
    assert.equal(checks, 40);
    assert.equal(r.calls[0]!.fields.get("media_type"), "REELS");
    assert.ok(r.calls.every((c) => c.fields.get("appsecret_proof") === PROOF));
  });

  await test("Instagram: processing that never ends is retried later; bad media is not", async () => {
    let checks = 0;
    const stuck = mockFetch((url) => json(url.pathname.endsWith("/media") ? { id: "C1" } : (checks++, { status_code: "IN_PROGRESS" })));
    const e = await expectError(instagram(stuck.fn).publish(post({ media: [video] })), "PROVIDER_DOWN");
    assert.equal(e.retryable, true);
    assert.equal(checks, 72, "six minutes of five-second checks");
    const broken = mockFetch((url) => json(url.pathname.endsWith("/media") ? { id: "C1" } : { status_code: "ERROR" }));
    await expectError(instagram(broken.fn).publish(post({ media: [video] })), "MEDIA_INVALID");
    await expectError(instagram(mockFetch(() => json({})).fn).publish(post()), "MEDIA_INVALID");
    const busy = mockFetch(() => json({ error: { code: 4 } }, 429));
    await expectError(instagram(busy.fn).publish(post({ media: [image] })), "RATE_LIMITED");
  });

  console.log(`\n${passed} meta adapter tests passed`);

  await test("comments are read with who wrote them, page by page", async () => {
    const m = mockFetch((url) =>
      url.searchParams.get("after")
        ? json({ data: [{ id: "c2", text: "second", timestamp: "2026-12-01T10:00:00+0000", from: { id: "u2", username: "alex" } }] })
        : json({ data: [{ id: "c1", text: "guide please", timestamp: "2026-12-01T11:00:00+0000", from: { id: "u1", username: "priya" } }, { id: "c0", text: "ours", timestamp: "2026-12-01T09:00:00+0000", from: { id: "IG1", username: "brand" } }], paging: { next: "https://graph.facebook.com/v27.0/M1/comments?after=x" } }),
    );
    const out = await instagramAdapter({ ...CFG, fetch: m.fn }).comments!({ accessToken: "TOKEN", providerAccountId: "IG1", providerPostId: "M1" });
    assert.deepEqual(out.map((c) => [c.commentId, c.username, c.fromSelf]), [["c1", "priya", false], ["c0", "brand", true], ["c2", "alex", false]]);
    assert.equal(out[0]!.commentedAt, "2026-12-01T11:00:00.000Z");
    assert.ok(m.urls[0]!.includes("/M1/comments") && m.urls[0]!.includes("appsecret_proof="));
  });

  await test("a private reply names the comment, and an unknown outcome is never retried", async () => {
    let body: unknown;
    const m = mockFetch((_url, init) => {
      body = JSON.parse(String(init!.body));
      return json({ recipient_id: "r1", message_id: "mid-1" });
    });
    const adapter = instagramAdapter({ ...CFG, fetch: m.fn });
    const out = await adapter.dm!({ accessToken: "TOKEN", providerAccountId: "IG1", commentId: "c1", message: "Here it is" });
    assert.equal(out.messageId, "mid-1");
    assert.deepEqual(body, { recipient: { comment_id: "c1" }, message: { text: "Here it is" } });
    assert.ok(m.urls[0]!.includes("/IG1/messages") && !m.urls[0]!.includes("Here"), "the words travel in the body, not the address");

    const down = instagramAdapter({ ...CFG, fetch: mockFetch(() => json({ error: { code: 2 } }, 500)).fn });
    await expectError(down.dm!({ accessToken: "TOKEN", providerAccountId: "IG1", commentId: "c1", message: "x" }), "UNKNOWN");
    const limited = instagramAdapter({ ...CFG, fetch: mockFetch(() => json({ error: { code: 4 } }, 429)).fn });
    await expectError(limited.dm!({ accessToken: "TOKEN", providerAccountId: "IG1", commentId: "c1", message: "x" }), "RATE_LIMITED");
    const refused = instagramAdapter({ ...CFG, fetch: mockFetch(() => json({ error: { code: 200 } }, 403)).fn });
    const e = await expectError(refused.dm!({ accessToken: "TOKEN", providerAccountId: "IG1", commentId: "c1", message: "x" }), "PLATFORM_REJECTED");
    assert.match(e!.message, /permission/i);
  });

  await test("a public reply goes under the comment", async () => {
    const m = mockFetch(() => json({ id: "r-9" }));
    const out = await instagramAdapter({ ...CFG, fetch: m.fn }).reply!({ accessToken: "TOKEN", providerAccountId: "IG1", commentId: "c1", message: "Sent!" });
    assert.equal(out.replyId, "r-9");
    assert.ok(m.urls[0]!.includes("/c1/replies"));
  });

  await test("a pasted post link is found among the account's own posts, page by page", async () => {
    let page = 0;
    const m = mockFetch(() =>
      ++page === 1
        ? json({ data: [{ id: "M1", permalink: "https://www.instagram.com/p/AAAAA1/", caption: "one" }], paging: { next: "https://graph.facebook.com/v27.0/IG1/media?after=x" } })
        : json({ data: [{ id: "M2", permalink: "https://www.instagram.com/reel/BBBBB2/?x=1", caption: "two" }] }),
    );
    const find = (shortcode: string) => instagramAdapter({ ...CFG, fetch: m.fn }).findPost!({ accessToken: "TOKEN", providerAccountId: "IG1", shortcode });
    assert.deepEqual(await find("BBBBB2"), { providerPostId: "M2", caption: "two" });
    assert.ok(m.urls[0]!.includes("/IG1/media") && m.urls[0]!.includes("appsecret_proof="));
    page = 0;
    assert.equal(await find("NOTTHERE"), null);
  });

  await test("a next page address that is not Meta's is not followed", async () => {
    const m = mockFetch(() => json({ data: [], paging: { next: "https://evil.example/steal" } }));
    assert.equal(await instagramAdapter({ ...CFG, fetch: m.fn }).findPost!({ accessToken: "TOKEN", providerAccountId: "IG1", shortcode: "AAAAA1" }), null);
    assert.equal(m.urls.length, 1);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
