import assert from "node:assert/strict";
import { EMPTY_CTA, type BlogContent } from "../src/blog";
import { blogToWebflow } from "../src/blog-html-webflow";
import { UnreachableError } from "../src/net-guard";
import { multipart, webflowClient, webflowWriter } from "../src/webflow";
import { WEBFLOW_PARTS, guessWebflowMapping, webflowMappingProblem, webflowMappingSchema, type WebflowField, type WebflowSettings } from "../src/webflow-fields";
import { WebsiteError, type SitePicture, type SitePost } from "../src/website";
import { BLOG, SITE, TOKEN, TOPICS, fakeWebflow } from "./fake-webflow";

const problem = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof WebsiteError) return `${e.problem}: ${e.message}`;
    throw e;
  }
  return "none";
};
const f = (slug: string, name: string, type: string, required = false): WebflowField => ({ slug, name, type, required });

async function main() {
  // ---- which field gets what ----
  const usual = [f("name", "Name", "PlainText", true), f("slug", "Slug", "PlainText", true), f("post-body", "Post Body", "RichText"), f("post-summary", "Post Summary", "PlainText"), f("main-image", "Main Image", "Image"), f("thumbnail-image", "Thumbnail image", "Image"), f("featured", "Featured?", "Switch"), f("color", "Color", "Color")];
  assert.deepEqual(guessWebflowMapping(usual), { thumbnail: "thumbnail-image", body: "post-body", summary: "post-summary", cover: "main-image" }, "Webflow's own blog template is matched without help");
  assert.equal(webflowMappingProblem(usual, guessWebflowMapping(usual)), null);
  const seo = [...usual, f("seo-title", "SEO Title", "PlainText"), f("meta-description", "Meta Description", "PlainText"), f("author", "Author", "Reference"), f("category", "Category", "Option"), f("date", "Published date", "DateTime")];
  assert.deepEqual(guessWebflowMapping(seo), { searchTitle: "seo-title", searchText: "meta-description", thumbnail: "thumbnail-image", body: "post-body", summary: "post-summary", cover: "main-image", date: "date", author: "author", category: "category" });
  assert.equal(guessWebflowMapping([f("x1", "Words", "RichText")]).body, "x1", "the only rich text field is the text");
  assert.match(webflowMappingProblem(usual, {})!, /text of the post/);
  assert.match(webflowMappingProblem(usual, { body: "main-image" })!, /does not fit/);
  assert.match(webflowMappingProblem(usual, { body: "gone" })!, /does not fit/);
  assert.match(webflowMappingProblem(usual, { body: "name" })!, /does not fit/);
  assert.match(webflowMappingProblem(usual, { body: "post-body", cover: "main-image", thumbnail: "main-image" })!, /twice/);
  assert.match(webflowMappingProblem([...usual, f("color2", "Accent", "Color", true)], { body: "post-body" })!, /requires “Accent”.*optional/);
  assert.equal(webflowMappingSchema.safeParse({ body: "a b" }).success, false);
  assert.equal(webflowMappingSchema.safeParse({ body: "a", other: "b" }).success, false);

  // ---- the key ----
  {
    const w = fakeWebflow();
    const c = webflowClient(` ${TOKEN}\n`, w.fetch);
    assert.deepEqual(await c.site(), { id: SITE, name: "Harbour Coffee", url: "https://harbour.example", adminUrl: "https://webflow.com/design/harbour-coffee" });
    w.state.sites[0]!.customDomains = [];
    assert.equal((await c.site()).url, "https://harbour-coffee.webflow.io");
    assert.deepEqual((await c.collections(SITE)).map((x) => x.name), ["Categories", "Blog Posts"]);
    assert.equal((await c.fields(BLOG)).find((x) => x.slug === "topic")!.collectionId, TOPICS);
    w.state.sites.push({ ...w.state.sites[0]! });
    assert.match(await problem(c.site()), /^refused: .*several sites/, "a key for a whole account is not taken");
    assert.match(await problem(webflowClient("wrong", w.fetch).site()), /^login:/);
    const says = async (status: number, body?: unknown) => ((w.state.fail = { match: /./, status, body }), problem(c.collections(SITE)));
    assert.match(await says(403), /^refused: .*Read and write/);
    assert.match(await says(429), /^down:/);
    assert.match(await says(500), /^down:/);
    assert.match(await says(200, { collections: "?" }), /^down:/);
    assert.match(await says(400, { details: [{ param: '<img src=x onerror="1">' }] }), /^refused: Webflow did not accept the post\.$/, "text from outside is not shown");
    assert.match(await problem(webflowClient(TOKEN, async () => { throw new UnreachableError("x"); }).site()), /^down:/);
  }

  // ---- a post, from nothing to public ----
  const base: BlogContent = {
    title: "Rest & roast", category: "tips & tricks", author: "Maya", excerpt: "Short", metaTitle: "", metaDescription: "", coverAssetId: "cover", coverAlt: "Beans", faqs: [], cta: EMPTY_CTA, template: "classic", theme: "light",
    body: [{ type: "paragraph", text: [{ text: "Hello" }] }, { type: "image", assetId: "pic", alt: "A", caption: "" }],
  };
  const settings: WebflowSettings = {
    siteId: SITE, collectionId: BLOG, collectionSlug: "post", collectionName: "Blog Posts",
    fields: { body: "post-body", summary: "post-summary", cover: "main-image", thumbnail: "thumbnail-image", category: "topic", searchTitle: "meta-title", searchText: "meta-description", date: "published-on" },
  };
  const setup = async () => {
    const w = fakeWebflow();
    const site = webflowWriter(TOKEN, "https://harbour.example", settings, w.fetch);
    const pictures = new Map<string, SitePicture>();
    for (const id of ["cover", "pic"]) pictures.set(id, await site.addPicture({ name: `${id}.png`, type: "image/png", bytes: Buffer.from([0, 255, 13, 10, ...Buffer.from(id)]), alt: "" }));
    const post: SitePost = { content: base, slug: "rest-roast", date: "2026-12-25T10:00:00.000Z", picture: (a) => pictures.get(a) ?? null };
    return { w, site, pictures, post, items: () => w.state.items[BLOG]! };
  };
  {
    const { w, site, pictures, post, items } = await setup();
    assert.ok([...w.state.assets.values()].every((a) => a.stored), "the picture's bytes arrive whole");
    assert.equal((await site.picturesStillThere([pictures.get("cover")!.id, "f".repeat(24), 12, "../sites"])).size, 1);

    const id = await site.start("growth-os-1", post);
    assert.equal(items()[0]!.isDraft, true);
    assert.equal(items()[0]!.lastPublished, null, "nothing is public yet");
    assert.equal(await site.start("growth-os-1", post), id, "a draft left behind is used again");
    assert.equal(items().length, 1);

    assert.deepEqual(await site.write(id, post, false), { url: "https://harbour.example/post/rest-roast", live: false });
    assert.equal(items()[0]!.lastPublished, null);
    assert.deepEqual(await site.write(id, post, true), { url: "https://harbour.example/post/rest-roast", live: true });
    const d = items()[0]!.fieldData;
    assert.deepEqual([d.name, d.slug, d["post-summary"], d["meta-title"], d["meta-description"], d["published-on"]], ["Rest & roast", "rest-roast", "Short", "Rest & roast", "Short", "2026-12-25T10:00:00.000Z"]);
    assert.equal(d.topic, w.state.items[TOPICS]![0]!.id, "found although it is written with a capital there");
    assert.deepEqual(d["main-image"], { fileId: pictures.get("cover")!.id, url: pictures.get("cover")!.url, alt: "Beans" });
    assert.ok(String(d["post-body"]).includes(pictures.get("pic")!.url));
    assert.equal((await site.write(id, post, false)).live, true, "a public post stays public when it is changed as a draft");
    assert.ok(w.state.calls.filter((c) => /POST|PATCH/.test(c.method) && /\/items(\/[0-9a-f]{24})?\?/.test(c.url)).every((c) => c.url.includes("skipInvalidFiles=false")), "no picture is dropped without a word");

    items().length = 0;
    assert.match(await problem(site.write(id, post, true)), /^gone:/);
  }
  {
    // a category Webflow does not have is left out; a field deleted there as well, unless it is the text
    const { w, site, post, items } = await setup();
    await site.start("m", { ...post, content: { ...base, category: "Unknown" } });
    assert.ok(!("topic" in items()[0]!.fieldData));
    w.state.fields = w.state.fields.filter((x) => x.slug !== "meta-title");
    await webflowWriter(TOKEN, "https://harbour.example", settings, w.fetch).start("m2", post);
    assert.ok(!("meta-title" in items()[1]!.fieldData));
    w.state.fields = w.state.fields.filter((x) => x.slug !== "post-body");
    assert.match(await problem(webflowWriter(TOKEN, "https://harbour.example", settings, w.fetch).start("m3", post)), /field for the text/);
  }
  {
    // refusals in words a person can act on
    const { w, site, post } = await setup();
    const a = await site.start("a", post);
    await site.write(a, post, false);
    const b = await site.start("b", post);
    assert.match(await problem(site.write(b, post, false)), /already has this web address/);
    w.state.fields.find((x) => x.slug === "featured")!.isRequired = true;
    assert.match(await problem(site.start("c", post)), /field “featured”/);
    w.state.sites[0]!.lastPublished = null;
    assert.match(await problem(site.write(a, post, true)), /Publish the whole site once/);
    w.state.fail = { match: /publish/, status: 202, body: { publishedItemIds: [], errors: ["x"] } };
    assert.match(await problem(site.write(a, post, true)), /did not make it public/, "not public is not a success");
    w.state.fail = { match: /^POST \/$/, status: 400 };
    assert.match(await problem(site.addPicture({ name: "x.png", type: "image/png", bytes: Buffer.from("x"), alt: "" })), /did not take one of the pictures/);
  }

  // ---- rich text ----
  const html = blogToWebflow(
    {
      ...base,
      body: [
        { type: "paragraph", text: [{ text: '<wf-component id="x"> & "q"' }, { text: "go", bold: true, link: "https://a.example/?a=1&b=2" }] },
        { type: "image", assetId: "gone", alt: "", caption: "" },
        { type: "image", assetId: "pic", alt: 'a "b"', caption: "Hi" },
        { type: "cards", label: "Step", items: [{ title: "Grind", text: "Coarse.\nWait." }] },
        { type: "divider" },
      ],
      faqs: [{ q: "Why?", a: "So" }],
      cta: { title: "Visit", text: "", label: "Book", url: "example.com/b" },
    },
    (id) => (id === "pic" ? { id: 1, url: "https://cdn.example/p.png" } : null),
  );
  assert.ok(!html.includes("<wf-component"), "typed text cannot place a component of the website");
  assert.ok(html.includes('<a href="https://a.example/?a=1&amp;b=2"><strong>go</strong></a>'));
  assert.equal((html.match(/<img /g) ?? []).length, 1);
  assert.ok(html.includes("<h3>Step 01: Grind</h3><p>Coarse.<br>Wait.</p>") && html.includes('<a href="https://example.com/b">') && html.includes("<h3>Why?</h3><p>So</p>"));

  // ---- a signed value cannot break out of its place in the form ----
  assert.ok(!multipart({ 'a"\r\nx: y': "v" }, { name: 'p"\r\n.png', type: "image/png", bytes: Buffer.from("") }).body.toString().includes("\r\nx: y"));
  assert.equal(new Set(WEBFLOW_PARTS.map((p) => p.id)).size, WEBFLOW_PARTS.length);
  console.info("✓ webflow tests passed");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
