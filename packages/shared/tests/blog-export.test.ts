import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BLOG_KITS, EMPTY_CTA, type BlogContent } from "../src";
import { blogMarkdown, buildBlogExport } from "../src/blog-export";

const COVER = "11111111-1111-4111-8111-111111111111";
const PIC = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";
const content: BlogContent = {
  title: 'Launch "week" <b>& more</b></script>', category: "Guides", author: "Asha", excerpt: "A plan: it's short", metaTitle: "", metaDescription: "",
  coverAssetId: COVER, coverAlt: 'A "chart"', template: "bold", theme: "light",
  body: [
    { type: "heading", level: 2, text: [{ text: "Start *here*" }] },
    { type: "paragraph", text: [{ text: "Pick " }, { text: "one ", bold: true }, { text: "goal" }, { text: "\n" }, { text: "see us", link: "https://example.com/a_(b)" }] },
    { type: "list", ordered: true, items: [[{ text: "First" }], [{ text: "Second" }]] },
    { type: "image", assetId: PIC, alt: "Graph", caption: "Growth" },
    { type: "image", assetId: GONE, alt: "", caption: "" },
    { type: "cards", label: "Step", items: [{ title: "Plan", text: "Write" }] },
    { type: "divider" },
  ],
  faqs: [{ q: "When?", a: "Soon" }],
  cta: { title: "Ready?", text: "", label: "Start", url: "example.com/start" },
};
const base = { content, slug: "launch-week", date: "2026-12-25T10:00:00.000Z", brand: { name: "Acme", colors: { primary: "#B1D997" }, fonts: { heading: "Lora" } }, imageTypes: { [COVER]: "image/jpeg", [PIC]: "image/png" } };

for (const kit of BLOG_KITS) {
  const out = buildBlogExport({ ...base, kit: kit.id });
  assert.equal(out.fileName, `launch-week-${kit.id}.zip`);
  assert.ok(out.files["README.txt"]!.length > 200 && !out.files["README.txt"]!.includes("{slug}"), `${kit.id}: the guide names the post`);
  const at = Object.keys(out.files).find((f) => f.endsWith("post.json"))!;
  const post = JSON.parse(out.files[at]!);
  assert.equal(post.title, content.title);
  assert.equal(post.cover, "images/cover.jpg");
  assert.ok(post.html.includes('src="images/cover.jpg"') && post.html.includes('src="images/picture-1.png"') && !post.html.includes(GONE), "pictures are named files; a missing one is left out");
  assert.deepEqual(out.images.map((i) => [i.assetId, i.path.split("/").slice(-2).join("/")]), [[COVER, "images/cover.jpg"], [PIC, "images/picture-1.png"]]);
  assert.ok(post.structuredData.every((s: string) => !s.includes("</script") && !s.includes("images/")), "facts cannot close their tag and name no half address");
  // nothing of ours leaks into a customer's website: no upload ids, no storage links, no unfinished marks
  const all = Object.values(out.files).join("\n");
  assert.ok(!all.includes(COVER) && !all.includes(PIC) && !all.includes("@@") && !/r2\.cloudflarestorage|X-Amz/.test(all), kit.id);
  assert.ok(Object.keys(out.files).every((f) => !f.includes("..") && !f.startsWith("/")));
}
const html = buildBlogExport({ ...base, kit: "html" }).files;
assert.ok(html["blog/posts/launch-week/index.html"]!.startsWith("<!doctype html>") && !html["blog/posts/launch-week/index.html"]!.includes("og:image"));
assert.ok(html["blog/posts/launch-week/article.html"]!.startsWith("<style>"));
assert.ok(buildBlogExport({ ...base, kit: "react" }).images[0]!.path === "public/blog/launch-week/images/cover.jpg");

const md = blogMarkdown(content, "launch-week", base.date, (id) => (id === PIC ? "images/p.png" : null));
assert.ok(md.startsWith('---\ntitle: "Launch \\"week\\" <b>& more</b></script>"\nslug: "launch-week"\ndate: "2026-12-25"\n'));
assert.ok(md.includes("## Start \\*here\\*") && md.includes("Pick **one** goal  \n[see us](https://example.com/a_%28b%29)"), "marks hug the words and brackets cannot end a link early");
assert.ok(md.includes("1. First\n2. Second") && md.includes("![Graph](images/p.png)") && md.includes("### Step 1: Plan") && md.includes("### When?") && md.includes("[Start](https://example.com/start)"));
assert.ok(!blogMarkdown({ ...content, cta: EMPTY_CTA, faqs: [] }, "x", base.date, () => null).includes("Frequently"));

// `tsx tests/blog-export.test.ts <folder>` also writes every kit with two posts, to run them on real servers
const folder = process.argv[2];
if (folder) {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const older = { ...base, slug: "older-post", date: "2026-11-01T00:00:00.000Z", content: { ...content, title: "Older post", coverAssetId: null, theme: "dark" as const } };
  for (const kit of BLOG_KITS) {
    for (const one of [older, base]) {
      const out = buildBlogExport({ ...one, kit: kit.id });
      const write = (path: string, data: string | Buffer) => {
        const file = join(folder, kit.id, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, data);
      };
      for (const [path, text] of Object.entries(out.files)) write(path, text);
      for (const i of out.images) write(i.path, png);
    }
  }
}

console.log("✓ blog export tests passed");
