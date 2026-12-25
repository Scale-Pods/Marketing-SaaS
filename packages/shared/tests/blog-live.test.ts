import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIVE_KITS, connectCustomSchema, type BlogContent } from "../src";
import { buildLiveKit, buildLivePost, liveKeyHash, livePostUrl, newLiveKey } from "../src/blog-live";

// ---- the key ----
const { key, hash } = newLiveKey();
assert.match(key, /^gblog_[A-Za-z0-9_-]{43}$/);
assert.match(hash, /^[0-9a-f]{64}$/);
assert.equal(liveKeyHash(key), hash);
assert.notEqual(newLiveKey().key, key);
for (const bad of ["", "gblog_short", `${key}x`, key.replace("gblog_", "other_"), "Bearer " + key]) assert.equal(liveKeyHash(bad), null, bad);

// ---- where a post is on the website ----
assert.equal(livePostUrl("https://example.com/blog/", "php", "my-post"), "https://example.com/blog/?post=my-post");
assert.equal(livePostUrl("https://example.com/blog", "node", "my-post"), "https://example.com/blog/my-post");
assert.equal(livePostUrl("https://example.com/", "react", "my-post"), "https://example.com/my-post");

// ---- what is asked for when a website is connected ----
const ask = { brandId: "11111111-1111-4111-8111-111111111111", address: "https://example.com/blog", kit: "php" };
assert.ok(connectCustomSchema.safeParse(ask).success);
assert.ok(!connectCustomSchema.safeParse({ ...ask, kit: "html" }).success, "a plain page cannot read posts by itself");
assert.ok(!connectCustomSchema.safeParse({ ...ask, extra: 1 }).success);

// ---- the copy a website reads ----
const COVER = "11111111-1111-4111-8111-111111111111";
const PIC = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";
const content: BlogContent = {
  title: "Launch week", category: "Guides", author: "Asha", excerpt: "A plan", metaTitle: "", metaDescription: "", coverAssetId: COVER, coverAlt: "A chart", template: "bold", theme: "light",
  body: [
    { type: "paragraph", text: [{ text: "Hello" }] },
    { type: "image", assetId: PIC, alt: "Graph", caption: "" },
    { type: "image", assetId: GONE, alt: "", caption: "" },
  ],
  faqs: [], cta: { title: "", text: "", label: "", url: "" },
};
const { data, pictures } = buildLivePost({
  content, slug: "launch-week", date: "2026-12-25T10:00:00.000Z", brand: { name: "Acme", colors: {}, fonts: {} },
  imageTypes: { [COVER]: "image/jpeg", [PIC]: "image/png" }, pictureUrl: (id) => `https://app.example/media/blog/site/${id}`,
});
assert.equal(data.slug, "launch-week");
assert.equal(data.date, "2026-12-25");
assert.equal(data.cover, `https://app.example/media/blog/site/${COVER}`);
assert.ok(data.html.includes(`src="https://app.example/media/blog/site/${PIC}"`) && !data.html.includes(GONE) && !data.html.includes('src="images/'));
assert.ok(data.structuredData[0]!.includes(`/media/blog/site/${COVER}`), "search engines get the full address");
assert.deepEqual(Object.keys(pictures).sort(), [COVER, PIC].sort(), "only pictures of this post may be fetched");
assert.ok(!JSON.stringify(data).match(/r2\.cloudflarestorage|X-Amz/));

// ---- the files for the website ----
for (const kit of LIVE_KITS) {
  const files = buildLiveKit(kit.id, "https://app.example/api/blog/live");
  const all = Object.values(files).join("\n");
  assert.ok(all.includes("https://app.example/api/blog/live") && all.includes("BLOG_KEY"), kit.id);
  assert.ok(!all.includes("@@") && !/gblog_[A-Za-z0-9_-]{43}/.test(all), `${kit.id}: no unfinished marks, no key`);
  assert.ok(files["README.txt"]!.length > 200, kit.id);
}

// ---- the Node.js files against a stand-in for the app ----
/** What the little program answers: a list, one post, or that it could not. */
type Reply = { url: string; cover: string; page: string; failed?: boolean; length?: number };

async function againstStandIn() {
  let mode: "ok" | "down" | "refused" = "ok";
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url!);
    const send = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.headers.authorization !== `Bearer ${key}` || mode === "refused") return send(401, { error: {} });
    if (mode === "down") return send(500, { error: {} });
    if (req.url === "/api/posts") return send(200, { posts: [{ slug: data.slug, title: data.title, summary: data.summary, date: data.date, cover: data.cover, coverAlt: data.coverAlt }] });
    if (req.url === `/api/posts/${data.slug}`) return send(200, { post: data });
    return send(404, { error: {} });
});
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const dir = mkdtempSync(join(tmpdir(), "blog-live-"));
  try {
    const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    writeFileSync(join(dir, "posts.cjs"), buildLiveKit("node", api)["blog/blog-posts.cjs"]!);
    writeFileSync(
      join(dir, "try.cjs"),
      `const blog = require("./posts.cjs");
let now = Date.now();
Date.now = () => now;
const tell = (x) => process.stdout.write(JSON.stringify(x) + "\\n");
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (line) => {
  const [what, arg] = line.trim().split(" ");
  try {
    if (what === "later") { now += 6 * 60 * 1000; tell("ok"); }
    else if (what === "list") tell((await blog.allPosts("/blog")).map((p) => [p.slug, p.url, p.cover]));
    else { const p = await blog.getPost(arg, "/blog"); tell(p && { url: p.url, cover: p.cover, page: blog.postPage(p) }); }
  } catch (e) { tell({ failed: true }); }
});
`,
    );
    const child = execFile(process.execPath, [join(dir, "try.cjs")], { env: { ...process.env, BLOG_KEY: key } });
    let buffer = "";
    const waiting: ((v: Reply) => void)[] = [];
    child.stdout!.on("data", (chunk) => {
      buffer += chunk;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        waiting.shift()?.(JSON.parse(buffer.slice(0, at)));
        buffer = buffer.slice(at + 1);
      }
    });
    const say = (line: string) =>
      new Promise<Reply>((done) => {
        waiting.push(done);
        child.stdin!.write(line + "\n");
      });

    assert.deepEqual(await say("list"), [["launch-week", "/blog/launch-week", data.cover]]);
    const post = await say("get launch-week");
    assert.equal(post.cover, data.cover, "a full picture address is left as it is");
    assert.ok(post.page.includes(data.html) && !post.page.includes("/blog/https://"));
    const before = asked.length;
    assert.equal(await say("get not-a-post"), null);
    assert.equal(await say("get ../secrets"), null);
    assert.equal(asked.length, before, "a name that is not in the list costs no request");
    await say("list");
    assert.equal(asked.length, before, "for a few minutes the copy is used");

    mode = "down";
    await say("later");
    assert.equal((await say("list")).length, 1, "the last copy stays when the app cannot be reached");
    assert.equal((await say("get launch-week")).url, "/blog/launch-week");

    mode = "refused";
    await say("later");
    assert.deepEqual(await say("list"), [], "a key that was taken away shows nothing");
    assert.equal(await say("get launch-week"), null);
    mode = "down";
    await say("later");
    const gone = await say("list");
    assert.ok(gone.failed || gone.length === 0, "and the old copy does not come back");
    child.kill();
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

againstStandIn().then(
  () => console.log("✓ blog live tests passed"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
