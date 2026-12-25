import { safeLink, type BlogBlock, type BlogContent, type BlogText } from "./blog";
import { escapeHtml } from "./blog-render";
import type { SitePicture } from "./website";

/**
 * A post for Webflow's rich text field, which knows only plain parts: headings, text, lists, quotes, links and pictures.
 * Boxes become a heading with text, a dividing line is left out. The website's own design does the rest.
 */
const lines = (s: string) => escapeHtml(s.trim()).replace(/\r?\n/g, "<br>");
const inline = (text: BlogText[]) =>
  text
    .map((t) => {
      let out = escapeHtml(t.text).replace(/\r?\n/g, "<br>");
      if (t.italic) out = `<em>${out}</em>`;
      if (t.bold) out = `<strong>${out}</strong>`;
      const link = t.link ? safeLink(t.link) : null;
      return link ? `<a href="${escapeHtml(link)}">${out}</a>` : out;
    })
    .join("");

function block(b: BlogBlock, picture: (assetId: string) => SitePicture | null): string {
  switch (b.type) {
    case "heading":
      return `<h${b.level}>${inline(b.text)}</h${b.level}>`;
    case "paragraph":
      return `<p>${inline(b.text)}</p>`;
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      return `<${tag}>${b.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${tag}>`;
    }
    case "quote":
      return `<blockquote>${inline(b.text)}</blockquote>`;
    case "image": {
      const p = picture(b.assetId);
      if (!p) return "";
      const caption = b.caption.trim() ? `<figcaption>${lines(b.caption)}</figcaption>` : "";
      return `<figure class="w-richtext-align-fullwidth w-richtext-figure-type-image"><div><img src="${escapeHtml(p.url)}" alt="${escapeHtml(b.alt)}" loading="lazy"></div>${caption}</figure>`;
    }
    case "cards":
      return b.items
        .map((item, i) => {
          const step = b.label.trim() ? `${escapeHtml(b.label.trim())} ${String(i + 1).padStart(2, "0")}` : "";
          const title = [step, escapeHtml(item.title.trim())].filter(Boolean).join(": ");
          return `${title ? `<h3>${title}</h3>` : ""}${item.text.trim() ? `<p>${lines(item.text)}</p>` : ""}`;
        })
        .join("");
    case "divider":
      return "";
  }
}

export function blogToWebflow(c: BlogContent, picture: (assetId: string) => SitePicture | null): string {
  const link = c.cta.label.trim() ? safeLink(c.cta.url) : null;
  return [
    ...c.body.map((b) => block(b, picture)),
    c.cta.title.trim() ? `<h2>${escapeHtml(c.cta.title.trim())}</h2>` : "",
    c.cta.text.trim() ? `<p>${lines(c.cta.text)}</p>` : "",
    link ? `<p><a href="${escapeHtml(link)}"><strong>${escapeHtml(c.cta.label.trim())}</strong></a></p>` : "",
    ...(c.faqs.length ? ["<h2>Frequently asked questions</h2>", ...c.faqs.map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${lines(f.a)}</p>`)] : []),
  ].join("");
}
