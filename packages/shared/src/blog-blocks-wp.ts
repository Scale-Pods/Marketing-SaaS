import { safeLink, type BlogBlock, type BlogContent, type BlogText } from "./blog";
import { escapeHtml } from "./blog-render";

/**
 * A post as WordPress blocks: it takes the look of the customer's own website and can be edited there like any other
 * post. The website draws the title, cover, date and author itself. The markup must match what WordPress saves, to the
 * letter, or its editor reports a damaged block: try changes in a real editor.
 */
export interface WpPicture {
  id: number;
  url: string;
}

/** Plain text the way WordPress stores it itself. */
export const wpPlain = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The same for text inside a post, where "[" would start a shortcode: that runs code of the website's plugins. */
export const wpText = (s: string) => wpPlain(s).replace(/\[/g, "&#091;").replace(/\]/g, "&#093;");
const lines = (s: string) => wpText(s.trim()).replace(/\r?\n/g, "<br>");
const attr = (s: string) => escapeHtml(s).replace(/\[/g, "&#091;").replace(/\]/g, "&#093;");
const href = (s: string) => escapeHtml(s.replace(/\[/g, "%5B").replace(/\]/g, "%5D"));

const inline = (text: BlogText[]) =>
  text
    .map((t) => {
      let out = wpText(t.text).replace(/\r?\n/g, "<br>");
      if (t.italic) out = `<em>${out}</em>`;
      if (t.bold) out = `<strong>${out}</strong>`;
      const link = t.link ? safeLink(t.link) : null;
      return link ? `<a href="${href(link)}">${out}</a>` : out;
    })
    .join("");

const wrap = (name: string, html: string, attrs?: object) => `<!-- wp:${name}${attrs ? ` ${JSON.stringify(attrs)}` : ""} -->\n${html}\n<!-- /wp:${name} -->`;
const paragraph = (html: string) => wrap("paragraph", `<p>${html}</p>`);
const heading = (level: 2 | 3, html: string) => wrap("heading", `<h${level} class="wp-block-heading">${html}</h${level}>`, level === 2 ? undefined : { level });

/** A box with a thin line around it, for cards and the closing box. */
function box(inner: string[]): string {
  const side = "24px";
  return wrap(
    "group",
    `<div class="wp-block-group" style="border-width:1px;border-radius:12px;padding-top:${side};padding-right:${side};padding-bottom:${side};padding-left:${side}">${inner.join("\n\n")}</div>`,
    { style: { border: { width: "1px", radius: "12px" }, spacing: { padding: { top: side, right: side, bottom: side, left: side } } }, layout: { type: "default" } },
  );
}

function block(b: BlogBlock, picture: (assetId: string) => WpPicture | null): string {
  switch (b.type) {
    case "heading":
      return heading(b.level, inline(b.text));
    case "paragraph":
      return paragraph(inline(b.text));
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      const items = b.items.map((i) => wrap("list-item", `<li>${inline(i)}</li>`)).join("\n\n");
      return wrap("list", `<${tag} class="wp-block-list">${items}</${tag}>`, b.ordered ? { ordered: true } : undefined);
    }
    case "quote":
      return wrap("quote", `<blockquote class="wp-block-quote">${paragraph(inline(b.text))}</blockquote>`);
    case "image": {
      const p = picture(b.assetId);
      if (!p) return "";
      const caption = b.caption.trim() ? `<figcaption class="wp-element-caption">${lines(b.caption)}</figcaption>` : "";
      return wrap("image", `<figure class="wp-block-image size-full"><img src="${href(p.url)}" alt="${attr(b.alt)}" class="wp-image-${p.id}"/>${caption}</figure>`, { id: p.id, sizeSlug: "full", linkDestination: "none" });
    }
    case "cards":
      return b.items
        .map((item, i) => {
          const step = b.label.trim() ? `${wpText(b.label.trim())} ${String(i + 1).padStart(2, "0")}` : "";
          const title = [step, wpText(item.title.trim())].filter(Boolean).join(": ");
          return box([title ? heading(3, title) : "", item.text.trim() ? paragraph(lines(item.text)) : ""].filter(Boolean));
        })
        .join("\n\n");
    case "divider":
      return wrap("separator", `<hr class="wp-block-separator has-alpha-channel-opacity"/>`);
  }
}

export function blogToWordPress(c: BlogContent, picture: (assetId: string) => WpPicture | null): string {
  const link = c.cta.label.trim() ? safeLink(c.cta.url) : null;
  const closing = [
    c.cta.title.trim() ? heading(2, wpText(c.cta.title.trim())) : "",
    c.cta.text.trim() ? paragraph(lines(c.cta.text)) : "",
    link
      ? wrap("buttons", `<div class="wp-block-buttons">${wrap("button", `<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="${href(link)}">${wpText(c.cta.label.trim())}</a></div>`)}</div>`)
      : "",
  ].filter(Boolean);
  return [
    ...c.body.map((b) => block(b, picture)),
    closing.length ? box(closing) : "",
    ...(c.faqs.length
      ? [heading(2, "Frequently asked questions"), ...c.faqs.map((f) => wrap("details", `<details class="wp-block-details"><summary>${wpText(f.q)}</summary>${paragraph(lines(f.a))}</details>`))]
      : []),
  ]
    .filter(Boolean)
    .join("\n\n");
}
