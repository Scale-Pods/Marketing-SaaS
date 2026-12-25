import { blogWordCount, readingMinutes, safeLink, type BlogBlock, type BlogContent, type BlogTemplate, type BlogText, type BlogTheme } from "./blog";

/**
 * Blocks -> web page. The preview and every download use this same code, so what is approved is what goes out.
 * Everything typed by a person is escaped here; brand colours and fonts are checked before they reach the stylesheet.
 */
export interface BlogBrand {
  name: string;
  colors: Record<string, string | undefined>;
  fonts: Record<string, string | undefined>;
}

export interface BlogRenderOptions {
  brand: BlogBrand;
  /** The address of a picture by upload id, or null when it is gone. */
  imageUrl: (assetId: string) => string | null;
  /** ISO date shown on the post. */
  date?: string | null;
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const lines = (s: string) => escapeHtml(s).replace(/\r?\n/g, "<br>");

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: string | undefined, fallback: string) => (v && HEX.test(v) ? v : fallback);
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const luminance = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const contrastRatio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const mix = (a: string, b: string, share: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * share).toString(16).padStart(2, "0")).join("")}`;
};
/** The colour itself when it can be read on that background, else the nearest darker or lighter one that can. */
export function readableOn(color: string, bg: string): string {
  const towards = luminance(bg) > 0.18 ? "#000000" : "#ffffff";
  for (let share = 0; share < 1; share += 0.05) {
    const c = mix(color, towards, share);
    if (contrastRatio(c, bg) >= 4.5) return c;
  }
  return towards;
}

const fontName = (v: string | undefined, fallback: string) => (v && /^[A-Za-z0-9 -]{1,60}$/.test(v) ? v : fallback);
const fontsOf = (brand: BlogBrand) => ({ heading: fontName(brand.fonts.heading, "Inter"), body: fontName(brand.fonts.body, "Inter") });

// ---------------------------------------------------------------------------
// Stylesheet. Everything sits under .gblog, so it cannot restyle the website around it.
// ---------------------------------------------------------------------------
/** The colour behind the post: the brand's own when it is dark enough to read on, for the dark design. */
function pageColor(theme: BlogTheme, brand: BlogBrand): string {
  const own = hex(brand.colors.background, "#0b0f17");
  return theme === "light" ? "#ffffff" : luminance(own) < 0.03 ? own : "#0b0f17";
}

export function blogCss(template: BlogTemplate, theme: BlogTheme, brand: BlogBrand): string {
  const primary = hex(brand.colors.primary, "#2563eb");
  const dark = theme === "dark";
  const bg = pageColor(theme, brand);
  const c = dark
    ? { bg, surface: mix(bg, "#ffffff", 0.06), title: "#f3f5f9", text: "#c3ccda", muted: "#94a1b5", line: mix(bg, "#ffffff", 0.14) }
    : { bg, surface: "#f6f7f9", title: "#111827", text: "#374151", muted: "#667085", line: "#e5e7eb" };
  const accent = readableOn(primary, bg);
  const onPrimary = contrastRatio("#ffffff", primary) >= contrastRatio("#111827", primary) ? "#ffffff" : "#111827";
  const f = fontsOf(brand);

  const base = `
.gblog{--title:${c.title};--text:${c.text};--muted:${c.muted};--line:${c.line};--surface:${c.surface};--accent:${accent};--primary:${primary};--on-primary:${onPrimary};
background:${c.bg};color:var(--text);font-family:"${f.body}",system-ui,-apple-system,"Segoe UI",sans-serif;font-size:18px;line-height:1.75;overflow-wrap:break-word}
.gblog *{box-sizing:border-box}
.gblog-in{max-width:760px;margin:0 auto;padding:64px 24px 88px}
.gblog h1,.gblog h2,.gblog h3{font-family:"${f.heading}",Georgia,serif;color:var(--title);line-height:1.2;letter-spacing:-.01em;margin:0}
.gblog h1{font-size:clamp(34px,5.4vw,54px);line-height:1.1;margin:0 0 20px}
.gblog h2{font-size:clamp(25px,3.4vw,32px);margin:52px 0 16px}
.gblog h3{font-size:21px;margin:34px 0 10px}
.gblog p{margin:0 0 20px}
.gblog a{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.gblog strong{color:var(--title)}
.gblog ul,.gblog ol{margin:0 0 24px;padding-left:26px}
.gblog li{margin:0 0 8px}
.gblog li::marker{color:var(--accent)}
.gblog blockquote{margin:32px 0;padding:4px 0 4px 22px;border-left:4px solid var(--accent);color:var(--title);font-size:20px;font-style:italic}
.gblog hr{border:0;border-top:1px solid var(--line);margin:44px 0}
.gblog figure{margin:32px 0}
.gblog img{display:block;width:100%;height:auto;border-radius:14px}
.gblog figcaption{margin-top:10px;text-align:center;font-size:14px;color:var(--muted)}
.gblog-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:0 0 20px;font-size:14px;color:var(--muted)}
.gblog-tag{padding:3px 11px;border:1px solid var(--line);border-radius:999px;color:var(--accent);font-weight:600}
.gblog .gblog-lead{font-size:20px;color:var(--muted);margin:0 0 36px}
.gblog .gblog-cover{margin:0 0 44px}
.gblog-cards{display:grid;gap:14px;margin:28px 0 36px}
.gblog-card{padding:22px 24px;background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--primary);border-radius:12px}
.gblog-card h3{margin:0 0 6px}
.gblog-card p{margin:0;font-size:16px}
.gblog-step{display:block;margin-bottom:6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
.gblog-cta{margin:64px 0 0;padding:44px 28px;text-align:center;background:var(--surface);border:1px solid var(--line);border-radius:18px}
.gblog-cta h2{margin:0 0 10px}
.gblog-cta p{color:var(--muted);margin:0 0 24px}
.gblog a.gblog-button{display:inline-block;padding:13px 28px;border-radius:10px;background:var(--primary);color:var(--on-primary);font-weight:700;text-decoration:none}
.gblog details{border:1px solid var(--line);border-radius:12px;margin:0 0 12px;background:var(--surface)}
.gblog summary{cursor:pointer;padding:18px 22px;font-weight:600;color:var(--title)}
.gblog details p{padding:0 22px 20px;margin:0;font-size:16px}
@media (max-width:600px){.gblog{font-size:17px}.gblog-in{padding:40px 18px 64px}}`;

  const looks: Record<BlogTemplate, string> = {
    classic: "",
    magazine: `
.gblog-magazine .gblog-in{max-width:1080px}
.gblog-magazine .gblog-body,.gblog-magazine .gblog-cta,.gblog-magazine .gblog-faq{max-width:760px;margin-left:auto;margin-right:auto}
.gblog-magazine h1{font-size:clamp(38px,7vw,78px);letter-spacing:-.025em}
.gblog-magazine .gblog-lead{max-width:760px;font-size:22px}
.gblog-magazine .gblog-cover img{border-radius:20px;max-height:600px;object-fit:cover}
.gblog-magazine .gblog-body>p:first-of-type{font-size:21px;color:var(--title)}`,
    minimal: `
.gblog-minimal .gblog-in{max-width:660px}
.gblog-minimal h1{font-size:clamp(30px,4.4vw,42px)}
.gblog-minimal .gblog-tag{padding:0;border:0}
.gblog-minimal img,.gblog-minimal details{border-radius:0}
.gblog-minimal .gblog-card{padding:0 0 0 18px;background:none;border-width:0 0 0 2px;border-radius:0}
.gblog-minimal details{border-width:0 0 1px;background:none;margin:0}
.gblog-minimal summary{padding:16px 0}
.gblog-minimal details p{padding:0 0 18px}
.gblog-minimal .gblog-cta{padding:36px 0 0;text-align:left;background:none;border-width:1px 0 0;border-radius:0}`,
    bold: `
.gblog-bold .gblog-head{margin:0 0 44px;padding:clamp(28px,6vw,60px);background:var(--primary);border-radius:24px}
.gblog-bold .gblog-head h1,.gblog-bold .gblog-head .gblog-lead,.gblog-bold .gblog-head .gblog-meta,.gblog-bold .gblog-head .gblog-tag{color:var(--on-primary);border-color:currentColor}
.gblog-bold .gblog-head .gblog-lead{margin:0}
.gblog-bold .gblog-in{max-width:860px}
.gblog-bold .gblog-cards{grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.gblog-bold .gblog-card{border-left-width:1px;border-top:4px solid var(--primary)}
.gblog-bold .gblog-cta{background:var(--primary);border-color:var(--primary)}
.gblog-bold .gblog-cta h2,.gblog-bold .gblog-cta p{color:var(--on-primary)}
.gblog-bold a.gblog-button{background:var(--on-primary);color:var(--primary)}`,
  };
  return (base + looks[template]).trim();
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------
function inline(text: BlogText[]): string {
  return text
    .map((t) => {
      let out = lines(t.text);
      if (t.bold) out = `<strong>${out}</strong>`;
      if (t.italic) out = `<em>${out}</em>`;
      const href = t.link ? safeLink(t.link) : null;
      return href ? `<a href="${escapeHtml(href)}">${out}</a>` : out;
    })
    .join("");
}

function blockHtml(b: BlogBlock, imageUrl: BlogRenderOptions["imageUrl"]): string {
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
      const url = imageUrl(b.assetId);
      if (!url) return "";
      return `<figure><img src="${escapeHtml(url)}" alt="${escapeHtml(b.alt)}" loading="lazy">${b.caption.trim() ? `<figcaption>${lines(b.caption)}</figcaption>` : ""}</figure>`;
    }
    case "cards":
      return `<div class="gblog-cards">${b.items
        .map((item, i) => {
          const step = b.label.trim() ? `<span class="gblog-step">${escapeHtml(b.label.trim())} ${String(i + 1).padStart(2, "0")}</span>` : "";
          return `<div class="gblog-card">${step}${item.title.trim() ? `<h3>${escapeHtml(item.title)}</h3>` : ""}${item.text.trim() ? `<p>${lines(item.text)}</p>` : ""}</div>`;
        })
        .join("")}</div>`;
    case "divider":
      return "<hr>";
  }
}

/** The text of the post on its own: for systems that draw the title and cover themselves. */
export const renderBlogBody = (body: BlogBlock[], imageUrl: BlogRenderOptions["imageUrl"]) => body.map((b) => blockHtml(b, imageUrl)).filter(Boolean).join("\n");

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** The whole post as one <article>. Style it with blogCss(). */
export function renderBlogArticle(p: BlogContent, o: BlogRenderOptions): string {
  const meta = [
    p.category.trim() ? `<span class="gblog-tag">${escapeHtml(p.category.trim())}</span>` : "",
    p.author.trim() ? `<span>By ${escapeHtml(p.author.trim())}</span>` : "",
    o.date ? `<time datetime="${escapeHtml(o.date.slice(0, 10))}">${longDate(o.date)}</time>` : "",
    `<span>${readingMinutes(blogWordCount(p.body))} min read</span>`,
  ].join("");
  const coverUrl = p.coverAssetId ? o.imageUrl(p.coverAssetId) : null;
  const button = p.cta.label.trim() ? safeLink(p.cta.url) : null;
  const cta =
    p.cta.title.trim() || p.cta.text.trim() || button
      ? `<section class="gblog-cta">${p.cta.title.trim() ? `<h2>${escapeHtml(p.cta.title)}</h2>` : ""}${p.cta.text.trim() ? `<p>${lines(p.cta.text)}</p>` : ""}${
          button ? `<a class="gblog-button" href="${escapeHtml(button)}">${escapeHtml(p.cta.label)}</a>` : ""
        }</section>`
      : "";
  // <details> opens and closes in every browser without any script.
  const faq = p.faqs.length
    ? `<section class="gblog-faq"><h2>Frequently asked questions</h2>${p.faqs
        .map((f, i) => `<details${i === 0 ? " open" : ""}><summary>${escapeHtml(f.q)}</summary><p>${lines(f.a)}</p></details>`)
        .join("")}</section>`
    : "";

  return [
    `<article class="gblog gblog-${p.template}"><div class="gblog-in">`,
    `<header class="gblog-head"><div class="gblog-meta">${meta}</div><h1>${escapeHtml(p.title)}</h1>${p.excerpt.trim() ? `<p class="gblog-lead">${lines(p.excerpt)}</p>` : ""}</header>`,
    coverUrl ? `<figure class="gblog-cover"><img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(p.coverAlt)}"></figure>` : "",
    `<div class="gblog-body">`,
    renderBlogBody(p.body, o.imageUrl),
    `</div>`,
    cta,
    faq,
    `</div></article>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Search engines and social networks need a picture's full address; a file inside a download has none yet. */
const fullAddress = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

/** Facts for search engines (schema.org). "<" is written as an escape so the text cannot close the tag. */
export function blogJsonLd(p: BlogContent, o: BlogRenderOptions): string[] {
  const cover = fullAddress(p.coverAssetId ? o.imageUrl(p.coverAssetId) : null);
  const facts: object[] = [
    {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: p.title,
      description: p.metaDescription.trim() || p.excerpt.trim() || undefined,
      image: cover ?? undefined,
      datePublished: o.date ?? undefined,
      author: p.author.trim() ? { "@type": "Person", name: p.author.trim() } : { "@type": "Organization", name: o.brand.name },
      publisher: { "@type": "Organization", name: o.brand.name },
    },
  ];
  if (p.faqs.length) {
    facts.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: p.faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    });
  }
  return facts.map((f) => JSON.stringify(f).replace(/</g, "\\u003c"));
}

/** One address per font: a name Google does not have must not take the other one down with it. */
export const blogFontUrls = (brand: BlogBrand) =>
  [...new Set(Object.values(fontsOf(brand)))].map((f) => `https://fonts.googleapis.com/css2?family=${f.replace(/ /g, "+")}:wght@400;600;700&display=swap`);

/** A complete web page that works on its own. */
export function renderBlogPage(p: BlogContent, o: BlogRenderOptions, extraHead = ""): string {
  const title = escapeHtml(p.metaTitle.trim() || p.title.trim() || "Untitled post");
  const description = escapeHtml(p.metaDescription.trim() || p.excerpt.trim());
  const cover = fullAddress(p.coverAssetId ? o.imageUrl(p.coverAssetId) : null);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${description ? `<meta name="description" content="${description}">\n` : ""}<meta property="og:type" content="article">
<meta property="og:title" content="${title}">
${description ? `<meta property="og:description" content="${description}">\n` : ""}${cover ? `<meta property="og:image" content="${escapeHtml(cover)}">\n` : ""}${blogFontUrls(o.brand).map((u) => `<link rel="stylesheet" href="${escapeHtml(u)}">`).join("\n")}
<style>body{margin:0;background:${pageColor(p.theme, o.brand)}}
${blogCss(p.template, p.theme, o.brand)}</style>
${blogJsonLd(p, o).map((j) => `<script type="application/ld+json">${j}</script>`).join("\n")}
${extraHead}</head>
<body>
${renderBlogArticle(p, o)}
</body>
</html>
`;
}
