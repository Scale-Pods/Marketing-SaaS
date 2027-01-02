/**
 * Designed posts: the artwork comes from the picture model with no words; the headline, points, button and logo are set
 * here with the brand's colours and fonts. Text is real text, so it is always spelled right and changes for free.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { RATIO_VALUE, type BrandContext, type PostDesign, type StudioRatio } from "@growth-os/shared";
import type { BrowserPool } from "./browser";
import { carouselTheme, contrast, type CarouselTheme } from "./theme";
import { esc } from "./templates";

export interface DesignInput {
  design: PostDesign;
  ratio: StudioRatio;
  art: Uint8Array;
  brand: BrandContext;
  logo: Buffer | null;
}
export type Composer = (input: DesignInput) => Promise<Buffer>;

/** The shorter side of every designed picture. */
const SIDE = 1080;
export function designSize(ratio: StudioRatio): { width: number; height: number } {
  const r = RATIO_VALUE[ratio];
  return r >= 1 ? { width: Math.round(SIDE * r), height: SIDE } : { width: SIDE, height: Math.round(SIDE / r) };
}

interface Art {
  uri: string;
  /** True: the artwork stands free on one even colour, which the whole picture then takes. False: it is shown framed. */
  free: boolean;
  background: string;
  /** Artwork on an even colour unlike the brand's: shown whole on a card of that colour, never cut into. */
  card?: string;
}

const hexOf = (rgb: number[]) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** Artwork on an even background close to the brand's is cut to what is drawn and blended in; anything else is framed. */
export async function prepareArt(art: Uint8Array, brandBackground: string): Promise<Art> {
  const N = 64;
  const raw = await sharp(art).removeAlpha().resize(N, N, { fit: "fill" }).toColourspace("srgb").raw().toBuffer();
  const edge: number[][] = [];
  for (let i = 0; i < N; i++) {
    for (const [x, y] of [[i, 0], [i, N - 1], [0, i], [N - 1, i]] as const) {
      const at = (y * N + x) * 3;
      edge.push([raw[at]!, raw[at + 1]!, raw[at + 2]!]);
    }
  }
  const mean = [0, 1, 2].map((c) => edge.reduce((n, p) => n + p[c]!, 0) / edge.length);
  const spread = Math.max(...[0, 1, 2].map((c) => Math.sqrt(edge.reduce((n, p) => n + (p[c]! - mean[c]!) ** 2, 0) / edge.length)));
  const colour = hexOf(mean);
  const jpeg = (b: Buffer) => `data:image/png;base64,${b.toString("base64")}`;
  if (spread < 12) {
    try {
      const cut = await sharp(art).trim({ background: colour, threshold: 28 }).png().toBuffer();
      return contrast(colour, brandBackground) < 1.5 ? { uri: jpeg(cut), free: true, background: colour } : { uri: jpeg(cut), free: false, background: brandBackground, card: colour };
    } catch {
      // nothing but background: shown as it is
    }
  }
  return { uri: jpeg(await sharp(art).png().toBuffer()), free: false, background: brandBackground };
}

let serif: { css: string; dir: string } | null = null;
function serifCss(fontsDir: string): string {
  if (serif?.dir !== fontsDir) {
    const face = (file: string, style: string) =>
      `@font-face{font-family:'Instrument Serif';src:url(data:font/woff2;base64,${readFileSync(join(fontsDir, file)).toString("base64")}) format('woff2');font-weight:400;font-style:${style};font-display:block;}`;
    serif = { dir: fontsDir, css: face("InstrumentSerif-Regular.woff2", "normal") + face("InstrumentSerif-Italic.woff2", "italic") };
  }
  return serif.css;
}

function headline(d: PostDesign): string {
  const all = esc(d.headline);
  return d.accent ? all.replace(esc(d.accent), `<em>${esc(d.accent)}</em>`) : all;
}

export function designHtml(
  d: PostDesign,
  t: CarouselTheme,
  o: { width: number; height: number; art: Art; serif: string | null; site: string },
): string {
  const wide = o.width / o.height > 1.2;
  const bg = o.art.background;
  const points = d.layout === "picture" ? [] : d.points;
  const head = `<h1>${headline(d)}</h1>`;
  const sub = d.subline ? `<p class="sub">${esc(d.subline)}</p>` : "";
  const art = `<div class="art${o.art.free ? " free" : o.art.card ? " card" : ""}"${o.art.card ? ` style="background:${o.art.card}"` : ""}><img src="${o.art.uri}" alt=""></div>`;
  const list =
    points.length === 0
      ? ""
      : `<div class="points ${d.layout === "list" || wide ? "rows" : "cols"}">${points.map((p, i) => `<div><b>${i + 1}</b><span>${esc(p)}</span></div>`).join("")}</div>`;
  const top = `<div class="top">${t.logo ? `<img class="logo" src="${t.logo}" alt="">` : `<span class="name">${esc(t.brandName)}</span>`}${d.eyebrow ? `<span class="eyebrow">${esc(d.eyebrow)}</span>` : ""}</div>`;
  const foot = `<div class="foot">${d.button ? `<span class="pill">${esc(d.button)}</span>` : "<span></span>"}<span class="site">${esc(o.site)}</span></div>`;
  const body = wide
    ? `<div class="left">${top}<div class="words">${head}${sub}${list}</div>${foot}</div>${art}`
    : d.layout === "picture"
      ? `${top}${art}<div class="words">${head}${sub}</div>${foot}`
      : `${top}<div class="words">${head}${sub}</div>${art}${list}${foot}`;

  return `<!doctype html><html><head><meta charset="utf-8"><style>${t.fontCss}${o.serif ?? ""}
*{box-sizing:border-box;margin:0;padding:0}
body{width:${o.width}px;height:${o.height}px;overflow:hidden;background:${bg};color:${t.text};font-family:'${t.font}',sans-serif;-webkit-font-smoothing:antialiased;padding:64px 72px;display:flex;flex-direction:${wide ? "row" : "column"};gap:${wide ? 56 : 34}px}
.left{width:46%;flex:none;display:flex;flex-direction:column;justify-content:space-between;gap:30px;min-height:0}
.top{display:flex;justify-content:space-between;align-items:center;gap:24px;flex:none;min-height:56px}
.logo{max-height:64px;max-width:300px;object-fit:contain}
.name{font-weight:700;font-size:34px}
.eyebrow{font-weight:700;font-size:22px;letter-spacing:.14em;text-transform:uppercase;color:${t.accent};border:2px solid color-mix(in srgb,${t.accent} 45%,transparent);border-radius:999px;padding:12px 24px;white-space:nowrap}
.words{flex:none}
h1{${o.serif ? "font-family:'Instrument Serif',serif;font-weight:400;font-size:112px;letter-spacing:-.01em" : `font-weight:700;font-size:92px;letter-spacing:-.025em`};line-height:1.03;overflow-wrap:break-word}
h1 em{color:${t.accent};${o.serif ? "" : "font-style:normal"}}
.sub{margin-top:24px;font-weight:500;font-size:32px;line-height:1.38;color:color-mix(in srgb,${t.text} 74%,${bg})}
.art{flex:1;min-height:0;min-width:0;position:relative}
.art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:36px}
.art.free img{object-fit:contain;border-radius:0}
.art.card{border-radius:36px}
.art.card img{object-fit:contain;inset:24px;width:calc(100% - 48px);height:calc(100% - 48px);border-radius:0}
.points{flex:none;display:flex;gap:16px}
.points.rows{flex-direction:column;margin-top:${wide ? 30 : 0}px;gap:14px}
.points>div{flex:1;display:flex;align-items:center;gap:16px;background:color-mix(in srgb,${t.text} 6%,transparent);border:1px solid color-mix(in srgb,${t.text} 15%,transparent);border-radius:18px;padding:18px 22px;font-weight:600;font-size:25px;line-height:1.25}
.points b{flex:none;width:38px;height:38px;border-radius:12px;background:${t.accent};color:${t.onAccent};display:flex;align-items:center;justify-content:center;font-size:20px}
.foot{flex:none;display:flex;justify-content:space-between;align-items:center;gap:24px;min-height:76px}
.pill{background:${t.accent};color:${t.onAccent};font-weight:700;font-size:28px;padding:22px 36px;border-radius:999px}
.site{font-weight:600;font-size:24px;color:color-mix(in srgb,${t.text} 60%,${bg})}
</style></head><body>${body}</body></html>`;
}

/** Runs in the page: a long headline is made smaller until it fits, so the artwork keeps its room. */
const FIT = `(async () => {
  await document.fonts.ready;
  const h = document.querySelector("h1");
  const art = document.querySelector(".art");
  let size = parseFloat(getComputedStyle(h).fontSize);
  const tooBig = () => h.offsetHeight > size * 1.03 * 3.2 || h.scrollWidth > h.clientWidth + 1;
  const crowded = () => document.body.scrollHeight > document.body.clientHeight + 1 || art.clientHeight < Math.min(260, innerHeight * 0.22);
  const shrink = (least) => {
    while ((tooBig() || crowded()) && size > least) h.style.fontSize = (size -= 4) + "px";
  };
  // the headline gives a little first, then everything around it, and only then the headline again
  shrink(76);
  let scale = 1;
  while (crowded() && scale > 0.72) {
    scale -= 0.06;
    for (const el of document.querySelectorAll(".sub, .points>div, .pill")) el.style.zoom = String(scale);
  }
  shrink(54);
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
  // a framed picture may lose a little at its edges, never most of itself: a wide space gets a narrower frame
  const img = art.querySelector("img");
  if (!art.classList.contains("free") && !art.classList.contains("card") && img.naturalHeight) {
    const most = (art.clientHeight * img.naturalWidth * 1.7) / img.naturalHeight;
    if (most < art.clientWidth) { img.style.width = most + "px"; img.style.left = (art.clientWidth - most) / 2 + "px"; }
  }
})()`;

export function postComposer(pool: BrowserPool, fontsDir: string): Composer {
  return async ({ design, ratio, art, brand, logo }) => {
    const mark = logo ? await sharp(logo).resize({ height: 128, width: 600, fit: "inside" }).png().toBuffer().catch(() => null) : null;
    const theme = carouselTheme(brand, { logoPng: mark, fontsDir });
    const size = designSize(ratio);
    const site = brand.websiteUrl.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#]/)[0] ?? "";
    const html = designHtml(design, theme, {
      ...size,
      art: await prepareArt(art, theme.background),
      serif: /instrument serif/i.test(brand.fonts.heading) ? serifCss(fontsDir) : null,
      site,
    });
    const page = await pool.page(size.width, size.height);
    try {
      await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
      await page.evaluate(FIT);
      return Buffer.from(await page.screenshot({ type: "jpeg", quality: 92 }));
    } finally {
      await pool.release(page);
    }
  };
}
