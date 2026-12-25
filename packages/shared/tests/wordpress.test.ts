import assert from "node:assert/strict";
import { EMPTY_CTA, type BlogContent } from "../src/blog";
import { blogToWordPress } from "../src/blog-blocks-wp";
import { UnreachableError, safeRequest, type SafeFetch, type SafeRequest } from "../src/net-guard";
import { WebsiteError } from "../src/website";
import { authorizeUrl, findWordPress, siteAddress, wordPressClient, wordPressWriter, wpRoute } from "../src/wordpress";

type Reply = { status?: number; headers?: Record<string, string>; json?: unknown; body?: string };
function website(routes: (method: string, url: URL, init: SafeRequest) => Reply | "down") {
  const calls: { method: string; url: string; init: SafeRequest }[] = [];
  const fetch: SafeFetch = async (address, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url: address, init });
    const r = routes(method, new URL(address), init);
    if (r === "down") throw new UnreachableError("no answer");
    return { status: r.status ?? 200, headers: r.headers ?? {}, body: r.body ?? JSON.stringify(r.json ?? null) };
  };
  return { fetch, calls };
}
const problem = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof WebsiteError) return e.problem;
    throw e;
  }
  return "none";
};
const ROOT = { name: "Beans &amp; more", url: "https://shop.example/wp", home: "https://shop.example", namespaces: ["wp/v2"], authentication: { "application-passwords": { endpoints: {} } } };
const LOGIN = { apiUrl: "https://shop.example/wp-json/", login: "maya", secret: "abcd EFGH 1234" };

async function main() {
  // ---- connections go to public https addresses only ----
  for (const bad of ["http://example.com/", "https://localhost/", "https://127.0.0.1/", "https://[::ffff:7f00:1]/", "https://169.254.169.254/latest", "https://user:pw@example.com/", "https://db.internal/", "nonsense"]) {
    await assert.rejects(safeRequest(bad), /not allowed|not valid/, bad);
  }

  // ---- what people type ----
  assert.equal(siteAddress(" http://Example.com/ "), "https://example.com/");
  assert.equal(siteAddress("example.com/blog/wp-admin/edit.php?x=1"), "https://example.com/blog");
  for (const bad of ["", "beans", "a b.com", "javascript:alert(1)", "me:pw@example.com"]) assert.throws(() => siteAddress(bad), /web address/, bad);

  // ---- both forms of WordPress addresses ----
  assert.equal(wpRoute("https://a.example/wp-json/", "wp/v2/posts", { page: "2" }), "https://a.example/wp-json/wp/v2/posts?page=2");
  assert.equal(new URL(wpRoute("https://a.example/index.php?rest_route=/", "wp/v2/posts")).searchParams.get("rest_route"), "/wp/v2/posts");

  // ---- finding it ----
  {
    // follows the website to its real address, then to the interface it announces
    const { fetch } = website((_m, u) => {
      if (u.href === "https://shop.example/") return { status: 301, headers: { location: "https://www.shop.example/" } };
      if (u.href === "https://www.shop.example/") return { headers: { link: '<https://www.shop.example/api/>; rel="https://api.w.org/"' }, body: "<html>" };
      return u.pathname === "/api/" ? { json: ROOT } : { status: 404 };
    });
    const site = await findWordPress("shop.example", fetch);
    assert.deepEqual(site, { name: "Beans & more", url: "https://shop.example", apiUrl: "https://www.shop.example/api/", adminUrl: "https://shop.example/wp/wp-admin/" });
    assert.match(authorizeUrl(site), /^https:\/\/shop\.example\/wp\/wp-admin\/authorize-application\.php\?app_name=Growth\+OS&app_id=[0-9a-f-]{36}$/);
    assert.ok(!authorizeUrl(site).includes("success_url"), "a password must never travel in a web address");
  }
  const at = (root: unknown) => website((_m, u) => (u.pathname.includes("wp-json") ? { json: root } : { body: "<html>" })).fetch;
  await assert.rejects(findWordPress("shop.example", at({ ...ROOT, authentication: [] })), /switched off/);
  await assert.rejects(findWordPress("shop.example", at({ ...ROOT, home: "http://shop.example", url: "http://shop.example" })), /https/);
  await assert.rejects(findWordPress("shop.example", at("<html>")), /could not find WordPress/);
  await assert.rejects(findWordPress("shop.example", website(() => "down").fetch), /could not be reached/);
  await assert.rejects(findWordPress("shop.example", website((_m, u) => ({ status: 302, headers: { location: `${u.href}x` } })).fetch), /another address/);

  // ---- who may publish ----
  {
    const caps = (c: object) => website(() => ({ json: { id: 1, name: "Maya &amp; co", capabilities: c } }));
    const ok = caps({ edit_posts: true, publish_posts: true, upload_files: true });
    assert.deepEqual(await wordPressClient(LOGIN, ok.fetch).whoAmI(), { name: "Maya & co" });
    assert.equal(ok.calls[0]!.init.headers!.authorization, `Basic ${Buffer.from("maya:abcdEFGH1234").toString("base64")}`, "spaces are not part of the password");
    assert.equal(await problem(wordPressClient(LOGIN, caps({ edit_posts: true }).fetch).whoAmI()), "refused");
  }

  // ---- what each answer means ----
  const says = (r: Reply | "down") => problem(wordPressClient(LOGIN, website(() => r).fetch).whoAmI());
  assert.equal(await says({ status: 401, json: { code: "rest_not_logged_in" } }), "login");
  assert.equal(await says({ status: 403, json: { code: "rest_forbidden" } }), "refused");
  assert.equal(await says({ status: 404, json: { code: "rest_post_invalid_id" } }), "gone");
  assert.equal(await says({ status: 503, body: "<html>maintenance" }), "down");
  assert.equal(await says({ status: 429 }), "down");
  assert.equal(await says("down"), "down");
  assert.equal(await says({ status: 200, body: "<html>login page</html>" }), "down");
  {
    // a redirect is never followed with the password in hand
    const s = website(() => ({ status: 301, headers: { location: "https://elsewhere.example/" } }));
    assert.equal(await problem(wordPressClient(LOGIN, s.fetch).whoAmI()), "login");
    assert.equal(s.calls.length, 1);
  }

  // ---- categories ----
  {
    const s = website((m) => (m === "GET" ? { json: [{ id: 4, name: "Tips &amp; Tricks" }] } : { json: { id: 9, name: "x" } }));
    assert.equal(await wordPressClient(LOGIN, s.fetch).category("tips & tricks"), 4);
    assert.equal(await wordPressClient(LOGIN, s.fetch).category("News"), 9);
    const taken = website((m) => (m === "GET" ? { json: [] } : { status: 400, json: { code: "term_exists", data: { status: 400, term_id: 7 } } }));
    assert.equal(await wordPressClient(LOGIN, taken.fetch).category("News"), 7);
    const author = website((m) => (m === "GET" ? { json: [] } : { status: 403, json: { code: "rest_cannot_create" } }));
    assert.equal(await wordPressClient(LOGIN, author.fetch).category("News"), null, "an author cannot make one, and the post still goes out");
  }

  // ---- the post itself ----
  {
    const fields = { title: "A < b [x]", slug: "a", excerpt: "", content: "", coverId: null, categoryId: null };
    const s = website((_m, _u, init) => ({ json: { id: 5, link: "https://shop.example/a/", status: JSON.parse(String(init.body)).status ?? "draft" } }));
    const wp = wordPressClient(LOGIN, s.fetch);
    assert.deepEqual(await wp.writePost("5", { ...fields, live: true }), { url: "https://shop.example/a/", live: true });
    assert.deepEqual(await wp.writePost("5", { ...fields, live: false }), { url: "https://shop.example/a/", live: false });
    assert.ok(!("status" in JSON.parse(String(s.calls[1]!.init.body))), "a post that is public there is not hidden by sending it as a draft");
    assert.equal(JSON.parse(String(s.calls[0]!.init.body)).title, "A &lt; b [x]");

    const strange = website(() => ({ json: { id: 5, link: "javascript:alert(1)", status: "publish" } }));
    assert.equal((await wordPressClient(LOGIN, strange.fetch).writePost("5", { ...fields, live: true })).url, null, "only an https address is kept");
    const held = website(() => ({ json: { id: 5, link: "", status: "pending" } }));
    assert.equal(await problem(wordPressClient(LOGIN, held.fetch).writePost("5", { ...fields, live: true })), "refused", "not public is not a success");
    const binned = website(() => ({ json: { id: 5, link: "", status: "trash" } }));
    assert.equal(await problem(wordPressClient(LOGIN, binned.fetch).writePost("5", { ...fields, live: false })), "gone");
  }
  {
    // a draft left behind by a try that stopped is used again
    const s = website((m) => ({ json: m === "GET" ? [{ id: 31 }] : { id: 32 } }));
    assert.equal(await wordPressClient(LOGIN, s.fetch).startPost("growth-os-x", "T"), "31");
    assert.ok(s.calls.every((c) => c.method === "GET"));
  }

  // ---- blocks ----
  const base: BlogContent = {
    title: "T", category: "", author: "", excerpt: "", metaTitle: "", metaDescription: "", coverAssetId: null, coverAlt: "", body: [], faqs: [], cta: EMPTY_CTA, template: "classic", theme: "light",
  };
  const html = blogToWordPress(
    {
      ...base,
      body: [
        { type: "paragraph", text: [{ text: '<script>x</script> [gallery] "q" <!-- wp:html -->' }, { text: "go", bold: true, link: "https://a.example/?b=[c]&d" }] },
        { type: "image", assetId: "gone", alt: "", caption: "" },
        { type: "image", assetId: "pic", alt: 'a "b" [c]', caption: "Hi" },
      ],
      faqs: [{ q: "Why?", a: "Because\nso" }],
    },
    (id) => (id === "pic" ? { id: 8, url: "https://shop.example/p.png" } : null),
  );
  assert.ok(!html.includes("<script") && !/\[(gallery|c)\]/.test(html), "typed text can start neither a script nor a shortcode");
  assert.equal((html.match(/<!-- wp:html/g) ?? []).length, 0, "nor a block");
  assert.ok(html.includes('<a href="https://a.example/?b=%5Bc%5D&amp;d"><strong>go</strong></a>'));
  assert.ok(html.includes('<!-- wp:image {"id":8,"sizeSlug":"full","linkDestination":"none"} -->') && html.includes('class="wp-image-8"/>'));
  assert.equal((html.match(/wp:image /g) ?? []).length, 2, "a missing picture leaves nothing behind");
  assert.ok(html.includes("<summary>Why?</summary>") && html.includes("Because<br>so"));
  const opened = [...html.matchAll(/<!-- wp:([a-z-]+)/g)].map((m) => m[1]).sort();
  const closed = [...html.matchAll(/<!-- \/wp:([a-z-]+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(opened, closed);

  // ---- in the shape every website shares: nothing is lost on the way ----
  {
    const sent: { path: string; body: Record<string, unknown> }[] = [];
    const s = website((m, u, init) => {
      if (m === "POST") sent.push({ path: u.pathname, body: JSON.parse(String(init.body)) });
      if (u.pathname.endsWith("/categories")) return { json: [{ id: 4, name: "Tips" }] };
      if (m === "GET") return { json: [] };
      return { json: { id: 70, link: "https://shop.example/launch/", status: sent.at(-1)!.body.status ?? "draft" } };
    });
    const writer = wordPressWriter(LOGIN, wordPressClient(LOGIN, s.fetch));
    const post = {
      content: { ...base, title: "Launch", category: "tips", excerpt: "Short", coverAssetId: "c", body: [{ type: "image" as const, assetId: "p", alt: "", caption: "" }] },
      slug: "launch",
      date: "2026-12-25T00:00:00.000Z",
      picture: (a: string) => (a === "c" ? { id: 11, url: "https://shop.example/c.png" } : { id: 12, url: "https://shop.example/p.png" }),
    };
    const id = await writer.start("growth-os-9", post);
    assert.deepEqual(await writer.write(id, post, true), { url: "https://shop.example/launch/", live: true });
    assert.deepEqual(sent.map((x) => x.path), ["/wp-json/wp/v2/posts", "/wp-json/wp/v2/posts/70"]);
    assert.deepEqual(sent[0]!.body, { status: "draft", title: "Launch", content: "<!-- growth-os-9 -->" });
    const { content, ...rest } = sent[1]!.body;
    assert.deepEqual(rest, { title: "Launch", slug: "launch", excerpt: "Short", featured_media: 11, categories: [4], status: "publish" });
    assert.ok(String(content).includes('"id":12') && String(content).includes("https://shop.example/p.png"));
    assert.equal((await writer.picturesStillThere(["abc"])).size, 0);
  }

  console.info("✓ wordpress tests passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
