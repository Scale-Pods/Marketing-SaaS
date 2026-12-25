import { blogText, blogWordCount, readingMinutes, safeLink, type BlogBlock, type BlogContent, type BlogText } from "./blog";
import { blogCss, blogFontUrls, blogJsonLd, renderBlogArticle, renderBlogPage, type BlogBrand } from "./blog-render";
import { KIT_FILES, KIT_GUIDE, type BlogKit } from "./blog-kits";

/**
 * An approved post as files for someone else's website. Every kit carries the same post; the files around it differ.
 * Import as "@growth-os/shared/src/blog-export" from server code only: the kits are too long to send to every browser.
 */
export interface BlogExportInput {
  content: BlogContent;
  slug: string;
  /** ISO date shown on the post. */
  date: string;
  brand: BlogBrand;
  /** File type of each picture, by upload id. A picture that is missing here is left out of the post. */
  imageTypes: Record<string, string>;
  kit: BlogKit;
}

export interface BlogExport {
  fileName: string;
  /** Text files by path. */
  files: Record<string, string>;
  /** Where each picture goes. The caller adds the bytes. */
  images: { assetId: string; path: string }[];
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

const md = (s: string) => s.replace(/([\\`*_[\]<>#])/g, "\\$1");
const inline = (text: BlogText[]) =>
  text
    .map((t) => {
      if (t.text === "\n") return "  \n";
      // Marks must hug the words: "** bold**" is not bold in Markdown.
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t.text)!;
      if (!words) return t.text;
      let out = md(words);
      if (t.italic) out = `_${out}_`;
      if (t.bold) out = `**${out}**`;
      const href = t.link ? safeLink(t.link) : null;
      if (href) out = `[${out}](${href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
      return before + out + after;
    })
    .join("");

function blockMarkdown(b: BlogBlock, image: (id: string) => string | null): string {
  switch (b.type) {
    case "heading":
      return `${"#".repeat(b.level)} ${md(blogText(b.text))}`;
    case "paragraph":
      return inline(b.text);
    case "list":
      return b.items.map((i, n) => `${b.ordered ? `${n + 1}.` : "-"} ${inline(i).replace(/\n/g, "\n   ")}`).join("\n");
    case "quote":
      return `> ${inline(b.text).replace(/\n/g, "\n> ")}`;
    case "image": {
      const src = image(b.assetId);
      return src ? `![${md(b.alt)}](${src})${b.caption.trim() ? `\n\n_${md(b.caption.trim())}_` : ""}` : "";
    }
    case "cards":
      return b.items.map((i, n) => `### ${b.label.trim() ? `${md(b.label.trim())} ${n + 1}: ` : ""}${md(i.title)}\n\n${md(i.text)}`).join("\n\n");
    case "divider":
      return "---";
  }
}

/** The post as Markdown with its facts on top, for tools and static websites that read that. */
export function blogMarkdown(c: BlogContent, slug: string, date: string, image: (id: string) => string | null): string {
  const cover = c.coverAssetId ? image(c.coverAssetId) : null;
  // JSON strings are valid YAML, so nothing typed by a person can break the header.
  const facts = Object.entries({
    title: c.title, slug, date: date.slice(0, 10), description: c.metaDescription || c.excerpt, category: c.category, author: c.author, cover: cover ?? "",
  }).filter(([, v]) => v);
  const cta = c.cta.label.trim() ? safeLink(c.cta.url) : null;
  return [
    `---\n${facts.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---`,
    ...c.body.map((b) => blockMarkdown(b, image)),
    c.cta.title.trim() ? `## ${md(c.cta.title)}` : "",
    c.cta.text.trim() ? md(c.cta.text) : "",
    cta ? `[${md(c.cta.label)}](${cta})` : "",
    ...(c.faqs.length ? ["## Frequently asked questions", ...c.faqs.map((f) => `### ${md(f.q)}\n\n${md(f.a)}`)] : []),
  ]
    .filter(Boolean)
    .join("\n\n") + "\n";
}

/** One post as a website gets it: the same facts in a download and from the live connection. */
export function blogPostData(c: BlogContent, slug: string, date: string, brand: BlogBrand, imageUrl: (assetId: string) => string | null) {
  const options = { brand, imageUrl, date };
  return {
    format: "growth-os-blog/1",
    slug,
    title: c.title,
    summary: c.excerpt,
    category: c.category,
    author: c.author,
    date: date.slice(0, 10),
    minutes: readingMinutes(blogWordCount(c.body)),
    searchTitle: c.metaTitle.trim() || c.title,
    searchDescription: c.metaDescription.trim() || c.excerpt,
    cover: c.coverAssetId ? imageUrl(c.coverAssetId) : null,
    coverAlt: c.coverAlt,
    fonts: blogFontUrls(brand),
    structuredData: blogJsonLd(c, options),
    css: blogCss(c.template, c.theme, brand),
    html: renderBlogArticle(c, options),
  };
}
export type BlogPostData = ReturnType<typeof blogPostData>;

export function buildBlogExport(i: BlogExportInput): BlogExport {
  const { content: c, slug, brand, kit } = i;
  const used = [...new Set([c.coverAssetId, ...c.body.map((b) => (b.type === "image" ? b.assetId : null))])].filter((x): x is string => x !== null);
  const names = new Map<string, string>();
  for (const id of used) {
    const ext = EXT[i.imageTypes[id] ?? ""];
    if (ext) names.set(id, `images/${id === c.coverAssetId ? "cover" : `picture-${[...names.keys()].filter((k) => k !== c.coverAssetId).length + 1}`}.${ext}`);
  }
  const imageUrl = (id: string) => names.get(id) ?? null;
  const post = blogPostData(c, slug, i.date, brand, imageUrl);
  const { css, html } = post;
  const options = { brand, imageUrl, date: i.date };

  // Next.js serves pictures from its public folder; everything else keeps a post together in one folder.
  const react = kit === "react";
  const folder = react ? `content/blog/${slug}` : `blog/posts/${slug}`;
  const imageFolder = react ? `public/blog/${slug}` : folder;
  const files: Record<string, string> = {
    "README.txt": KIT_GUIDE[kit].replace(/\{slug\}/g, slug),
    // A download reads the post in its own folder, so the address of the live connection stays empty.
    ...Object.fromEntries(Object.entries(KIT_FILES[kit]).map(([path, text]) => [path, text.split("@@API@@").join("")])),
    [`${folder}/post.json`]: `${JSON.stringify(post, null, 2)}\n`,
    [`${folder}/post.md`]: blogMarkdown(c, slug, i.date, imageUrl),
  };
  if (kit === "html") {
    files[`${folder}/index.html`] = renderBlogPage(c, options);
    files[`${folder}/article.html`] = `<style>\n${css}\n</style>\n${html}\n`;
  }
  return { fileName: `${slug}-${kit}.zip`, files, images: [...names].map(([assetId, name]) => ({ assetId, path: `${imageFolder}/${name}` })) };
}
