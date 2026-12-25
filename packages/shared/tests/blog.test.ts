import assert from "node:assert/strict";
import {
  BLOG_TEMPLATES,
  blocksToDoc,
  blogBodySchema,
  blogChecks,
  blogCss,
  blogWordCount,
  contrastRatio,
  docToBlocks,
  readableOn,
  renderBlogArticle,
  renderBlogPage,
  safeLink,
  slugify,
  type BlogBlock,
  type BlogContent,
} from "../src";

// addresses ------------------------------------------------------------------
assert.equal(slugify("10 Ways to Grow — Fast!"), "10-ways-to-grow-fast");
assert.equal(slugify("Café & Crème brûlée"), "cafe-creme-brulee");
assert.equal(slugify("  --  "), "");
assert.ok(slugify("word ".repeat(60)).length <= 80 && !slugify("word ".repeat(60)).endsWith("-"));

// links: only web, mail, phone and in-site addresses survive ------------------
assert.equal(safeLink("https://example.com/a?b=1"), "https://example.com/a?b=1");
assert.equal(safeLink("example.com/pricing"), "https://example.com/pricing");
assert.equal(safeLink("mailto:hi@example.com"), "mailto:hi@example.com");
assert.equal(safeLink("/contact"), "/contact");
assert.equal(safeLink("#faq"), "#faq");
for (const bad of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "vbscript:x", "//evil.example", "", "just words"]) {
  assert.equal(safeLink(bad), null, JSON.stringify(bad));
}

// editor document <-> blocks ---------------------------------------------------
const A = "11111111-1111-4111-8111-111111111111";
const blocks: BlogBlock[] = [
  { type: "heading", level: 2, text: [{ text: "Why it matters" }] },
  { type: "paragraph", text: [{ text: "Plain, " }, { text: "bold", bold: true }, { text: " and " }, { text: "a link", link: "https://example.com/" }, { text: "\n" }, { text: "next line", italic: true }] },
  { type: "list", ordered: false, items: [[{ text: "One" }], [{ text: "Two", bold: true }]] },
  { type: "list", ordered: true, items: [[{ text: "First" }]] },
  { type: "quote", text: [{ text: "Said someone" }] },
  { type: "image", assetId: A, alt: "A chart", caption: "Growth" },
  { type: "cards", label: "Step", items: [{ title: "Plan", text: "Write it down" }] },
  { type: "divider" },
];
assert.deepEqual(blogBodySchema.parse(blocks), blocks);
assert.deepEqual(docToBlocks(blocksToDoc(blocks)), blocks, "nothing is lost between the editor and storage");
assert.deepEqual(docToBlocks({ type: "doc", content: [{ type: "paragraph" }, { type: "paragraph", content: [{ type: "text", text: "  " }] }] }), [], "empty lines are not stored");
assert.deepEqual(docToBlocks({ type: "doc", content: [{ type: "blogImage", attrs: { assetId: null } }, { type: "somethingNew" }] }), [], "a picture still uploading and unknown parts are left out");
assert.deepEqual(
  docToBlocks({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }] }),
  [{ type: "paragraph", text: [{ text: "x" }] }],
  "a dangerous link becomes plain text",
);
assert.equal(blocksToDoc([]).content?.length, 1, "an empty post still gives the editor a line to type on");
assert.ok(!blogBodySchema.safeParse([{ type: "html", html: "<b>" }]).success);
assert.ok(!blogBodySchema.safeParse([{ type: "image", assetId: "../../etc", alt: "", caption: "" }]).success);
assert.ok(!blogBodySchema.safeParse([{ type: "paragraph", text: [{ text: "x", link: "javascript:alert(1)" }] }]).success, "and is refused by the server");

// the page ---------------------------------------------------------------------
const post: BlogContent = {
  title: 'Growth <script>alert("t")</script>',
  category: "Guides & <i>tips</i>",
  author: "Asha",
  excerpt: "Short & sweet",
  metaTitle: "",
  metaDescription: "",
  coverAssetId: A,
  coverAlt: 'A "cover"',
  body: [...blocks, { type: "paragraph", text: [{ text: "<img src=x onerror=alert(1)>" }] }],
  faqs: [{ q: "Is it <b>free</b>?", a: "Yes.\nReally." }],
  cta: { title: "Ready?", text: "Talk to us", label: "Start", url: "example.com/start" },
  template: "classic",
  theme: "light",
};
const brand = { name: "Acme", colors: { primary: "#B1D997", background: "#04070D" }, fonts: { heading: "Instrument Serif", body: "Inter" } };
const opts = { brand, imageUrl: (id: string) => (id === A ? "https://media.example/a.png?x=1&y=2" : null), date: "2026-12-25T10:00:00.000Z" };
const html = renderBlogArticle(post, opts);
assert.ok(!html.includes("<script") && !html.includes("<img src=x") && !html.includes("<b>free") && !html.includes("<i>tips"), "typed text never becomes markup");
assert.ok(html.includes("Growth &lt;script&gt;") && html.includes("https://media.example/a.png?x=1&amp;y=2"));
assert.ok(html.includes("<strong>bold</strong>") && html.includes('<a href="https://example.com/"') && html.includes("<em>next line</em>") && html.includes("<br>"));
assert.ok(html.includes('href="https://example.com/start"') && html.includes("<details") && html.includes("Yes.<br>Really."));
assert.ok(html.includes("STEP 01") || /Step 01/.test(html), "numbered cards");
assert.equal((html.match(/<h1/g) ?? []).length, 1);
assert.ok(!renderBlogArticle(post, { ...opts, imageUrl: () => null }).includes("<img"), "a missing picture leaves no broken image");
const noButton = renderBlogArticle({ ...post, cta: { title: "Ready?", text: "", label: "Go", url: "javascript:alert(1)" } }, opts);
assert.ok(!noButton.includes("javascript:"), "a dangerous button link is dropped");

const page = renderBlogPage(post, opts);
assert.ok(page.startsWith("<!doctype html>") && page.includes("<title>Growth &lt;script&gt;") && page.includes('name="description" content="Short &amp; sweet"'));
assert.ok(renderBlogPage({ ...post, metaTitle: "Search title", metaDescription: "Search text" }, opts).includes("<title>Search title</title>"));
const ld = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
assert.deepEqual(ld.map((x) => x["@type"]), ["BlogPosting", "FAQPage"], "search engines get the post and its questions");
assert.equal(ld[0].headline, post.title);

assert.ok(renderBlogPage({ ...post, theme: "dark" }, opts).includes("body{margin:0;background:#04070D}"), "a dark page is dark to the bottom");

// brand values are data: they cannot break out of the stylesheet ----------------
const hostile = { name: "x", colors: { primary: "red;}body{display:none}", background: "url(https://evil)" }, fonts: { heading: 'A";}</style><script>', body: "" } };
for (const t of BLOG_TEMPLATES) {
  const css = blogCss(t.id, "dark", hostile);
  assert.ok(!css.includes("display:none}") && !css.includes("evil") && !css.includes("<"), t.id);
  assert.ok(renderBlogPage({ ...post, template: t.id }, opts).includes(`gblog-${t.id}`));
}

// text stays readable whatever the brand colour is --------------------------------
for (const bg of ["#FFFFFF", "#04070D"]) {
  for (const c of ["#B1D997", "#FFFF00", "#000000", "#FFFFFF", "#63A5E7", "#CC6B49"]) assert.ok(contrastRatio(readableOn(c, bg), bg) >= 4.5, `${c} on ${bg}`);
}

// what is still missing ------------------------------------------------------------
assert.equal(blogWordCount([{ type: "paragraph", text: [{ text: "one two " }, { text: "three" }] }]), 3);
const empty = blogChecks({ ...post, body: [], excerpt: "", coverAssetId: null });
assert.deepEqual(empty.filter((c) => c.required && !c.ok).map((c) => c.id), ["body"]);
assert.ok(blogChecks({ ...post, body: [{ type: "image", assetId: A, alt: "", caption: "" }] }).some((c) => c.id === "alt" && !c.ok));
assert.ok(blogChecks(post).every((c) => !c.required || c.ok));

console.log("✓ blog tests passed");
