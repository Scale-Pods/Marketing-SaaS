import { z } from "zod";

/**
 * A blog post in a form no website owns: plain blocks, never HTML. The editor writes it, and every way out (preview,
 * download, WordPress, Webflow...) is made from it. Pictures are named by upload id, so no link can go stale in it.
 */

/** Only web, mail, phone and in-site addresses. Anything else (javascript:, data:...) gives null. */
export function safeLink(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(s)) return null;
  if (s.startsWith("#")) return s;
  if (s.startsWith("/")) return s.startsWith("//") || s.startsWith("/\\") ? null : s;
  if (/^(mailto|tel):[^:]+$/i.test(s)) return s;
  const url = /^https?:\/\//i.test(s) ? s : /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#:].*)?$/i.test(s) ? `https://${s}` : null;
  if (!url) return null;
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
}

export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
}

const run = z
  .object({
    text: z.string().min(1).max(20000),
    bold: z.literal(true).optional(),
    italic: z.literal(true).optional(),
    link: z.string().max(2000).refine((l) => safeLink(l) !== null, "That link is not allowed.").optional(),
  })
  .strict();
const runs = z.array(run).min(1).max(500);

const block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), level: z.union([z.literal(2), z.literal(3)]), text: runs }).strict(),
  z.object({ type: z.literal("paragraph"), text: runs }).strict(),
  z.object({ type: z.literal("list"), ordered: z.boolean(), items: z.array(runs).min(1).max(200) }).strict(),
  z.object({ type: z.literal("quote"), text: runs }).strict(),
  z.object({ type: z.literal("image"), assetId: z.string().uuid(), alt: z.string().max(300), caption: z.string().max(300) }).strict(),
  z
    .object({
      type: z.literal("cards"),
      /** Numbers the cards: "Step" gives Step 01, Step 02. Empty for none. */
      label: z.string().max(20),
      items: z.array(z.object({ title: z.string().max(200), text: z.string().max(2000) }).strict()).min(1).max(20),
    })
    .strict(),
  z.object({ type: z.literal("divider") }).strict(),
]);

export const blogBodySchema = z.array(block).max(1000);
export const blogFaqsSchema = z.array(z.object({ q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(3000) }).strict()).max(20);
export const blogCtaSchema = z
  .object({ title: z.string().max(200), text: z.string().max(400), label: z.string().max(60), url: z.string().max(2000) })
  .strict();

export type BlogText = z.infer<typeof run>;
export type BlogBlock = z.infer<typeof block>;
export type BlogFaq = z.infer<typeof blogFaqsSchema>[number];
export type BlogCta = z.infer<typeof blogCtaSchema>;
export const EMPTY_CTA: BlogCta = { title: "", text: "", label: "", url: "" };

export const BLOG_TEMPLATES = [
  { id: "classic", name: "Classic", hint: "Centred column, calm and easy to read" },
  { id: "magazine", name: "Magazine", hint: "Wide cover with a large headline" },
  { id: "minimal", name: "Minimal", hint: "Text first, very few lines and boxes" },
  { id: "bold", name: "Bold", hint: "Brand colour behind the headline" },
] as const;
export type BlogTemplate = (typeof BLOG_TEMPLATES)[number]["id"];
export type BlogTheme = "light" | "dark";

export interface BlogContent {
  title: string;
  category: string;
  author: string;
  excerpt: string;
  metaTitle: string;
  metaDescription: string;
  coverAssetId: string | null;
  coverAlt: string;
  body: BlogBlock[];
  faqs: BlogFaq[];
  cta: BlogCta;
  template: BlogTemplate;
  theme: BlogTheme;
}

// ---------------------------------------------------------------------------
// The editor's own document (Tiptap JSON) <-> blocks
// ---------------------------------------------------------------------------
export interface EditorNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: EditorNode[];
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

function toRuns(nodes: EditorNode[] | undefined): BlogText[] {
  return (nodes ?? []).flatMap((n): BlogText[] => {
    if (n.type === "hardBreak") return [{ text: "\n" }];
    if (n.type !== "text" || !n.text) return [];
    const has = (type: string) => n.marks?.some((m) => m.type === type);
    const link = safeLink(str(n.marks?.find((m) => m.type === "link")?.attrs?.href));
    return [{ text: n.text, ...(has("bold") ? { bold: true as const } : {}), ...(has("italic") ? { italic: true as const } : {}), ...(link ? { link } : {}) }];
  });
}

const hasText = (text: BlogText[]) => text.some((t) => t.text.trim() !== "");

/** Paragraphs inside a list item or a quote become lines of one text. */
const joinParagraphs = (nodes: EditorNode[] | undefined): BlogText[] =>
  (nodes ?? []).map((p) => toRuns(p.content)).filter(hasText).flatMap((t, i) => (i === 0 ? t : [{ text: "\n" }, ...t]));

export function docToBlocks(doc: EditorNode): BlogBlock[] {
  return (doc.content ?? []).flatMap((n): BlogBlock[] => {
    switch (n.type) {
      case "heading": {
        const text = toRuns(n.content);
        return hasText(text) ? [{ type: "heading", level: n.attrs?.level === 3 ? 3 : 2, text }] : [];
      }
      case "paragraph": {
        const text = toRuns(n.content);
        return hasText(text) ? [{ type: "paragraph", text }] : [];
      }
      case "bulletList":
      case "orderedList": {
        const items = (n.content ?? []).map((li) => joinParagraphs(li.content)).filter(hasText);
        return items.length ? [{ type: "list", ordered: n.type === "orderedList", items }] : [];
      }
      case "blockquote": {
        const text = joinParagraphs(n.content);
        return hasText(text) ? [{ type: "quote", text }] : [];
      }
      case "horizontalRule":
        return [{ type: "divider" }];
      case "blogImage":
        return str(n.attrs?.assetId) ? [{ type: "image", assetId: str(n.attrs?.assetId), alt: str(n.attrs?.alt), caption: str(n.attrs?.caption) }] : [];
      case "blogCards": {
        const items = (Array.isArray(n.attrs?.items) ? (n.attrs.items as { title?: unknown; text?: unknown }[]) : [])
          .map((i) => ({ title: str(i.title), text: str(i.text) }))
          .filter((i) => i.title.trim() || i.text.trim());
        return items.length ? [{ type: "cards", label: str(n.attrs?.label).trim(), items }] : [];
      }
      default:
        return [];
    }
  });
}

function toNodes(text: BlogText[]): EditorNode[] {
  return text.map((t): EditorNode => {
    if (t.text === "\n") return { type: "hardBreak" };
    const marks = [
      ...(t.link ? [{ type: "link", attrs: { href: t.link } }] : []),
      ...(t.bold ? [{ type: "bold" }] : []),
      ...(t.italic ? [{ type: "italic" }] : []),
    ];
    return { type: "text", text: t.text, ...(marks.length ? { marks } : {}) };
  });
}

export function blocksToDoc(blocks: BlogBlock[]): EditorNode {
  const paragraph = (text: BlogText[]): EditorNode => ({ type: "paragraph", content: toNodes(text) });
  const content = blocks.map((b): EditorNode => {
    switch (b.type) {
      case "heading":
        return { type: "heading", attrs: { level: b.level }, content: toNodes(b.text) };
      case "paragraph":
        return paragraph(b.text);
      case "list":
        return { type: b.ordered ? "orderedList" : "bulletList", content: b.items.map((i) => ({ type: "listItem", content: [paragraph(i)] })) };
      case "quote":
        return { type: "blockquote", content: [paragraph(b.text)] };
      case "image":
        return { type: "blogImage", attrs: { assetId: b.assetId, alt: b.alt, caption: b.caption } };
      case "cards":
        return { type: "blogCards", attrs: { label: b.label, items: b.items } };
      case "divider":
        return { type: "horizontalRule" };
    }
  });
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

// ---------------------------------------------------------------------------
// Counting and checking
// ---------------------------------------------------------------------------
export const blogText = (text: BlogText[]) => text.map((t) => t.text).join("");

export function blogWordCount(blocks: BlogBlock[]): number {
  const words = blocks.map((b) => {
    if (b.type === "list") return b.items.map(blogText).join(" ");
    if (b.type === "cards") return b.items.map((i) => `${i.title} ${i.text}`).join(" ");
    return "text" in b ? blogText(b.text) : "";
  });
  return words.join(" ").split(/\s+/).filter(Boolean).length;
}

export const readingMinutes = (words: number) => Math.max(1, Math.round(words / 220));

export interface BlogCheck {
  id: string;
  label: string;
  ok: boolean;
  /** Must be right before the post can be sent for approval. The rest is advice. */
  required: boolean;
}

/** What is ready and what would help the post be found and read. */
export function blogChecks(p: BlogContent): BlogCheck[] {
  const searchTitle = p.metaTitle.trim() || p.title.trim();
  const searchText = p.metaDescription.trim() || p.excerpt.trim();
  const words = blogWordCount(p.body);
  const pictures = p.body.filter((b) => b.type === "image");
  return [
    { id: "title", label: "Has a title", ok: p.title.trim() !== "", required: true },
    { id: "body", label: "Has some text", ok: words > 0 || pictures.length > 0, required: true },
    { id: "searchTitle", label: "Search title is 60 characters or less", ok: searchTitle.length > 0 && searchTitle.length <= 60, required: false },
    { id: "searchText", label: "Search description is 50 to 160 characters", ok: searchText.length >= 50 && searchText.length <= 160, required: false },
    { id: "cover", label: "Has a cover picture", ok: p.coverAssetId !== null, required: false },
    { id: "headings", label: "Uses headings to split the text", ok: p.body.some((b) => b.type === "heading"), required: false },
    { id: "length", label: "Has at least 300 words", ok: words >= 300, required: false },
    { id: "alt", label: "Every picture is described for screen readers", ok: pictures.every((b) => b.alt.trim() !== "") && (!p.coverAssetId || p.coverAlt.trim() !== ""), required: false },
  ];
}
