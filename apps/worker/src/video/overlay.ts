import type { BrowserPool } from "../render/browser";
import { esc } from "../render/templates";
import type { CarouselTheme } from "../render/theme";

/**
 * A transparent PNG laid over a video shot: the brand's logo in the corner and, when the shot has words, the on-screen
 * text near the bottom. Drawn by the same headless browser, brand colours and embedded font as the carousel slides, so the
 * words are exact and spelled correctly (the video model is never asked to draw them).
 */
export async function overlayPng(pool: BrowserPool, theme: CarouselTheme, size: { width: number; height: number }, text: string): Promise<Buffer> {
  const w = size.width;
  const h = size.height;
  const pad = Math.round(w * 0.06);
  const fontPx = Math.max(34, Math.round(w * 0.06));
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
${theme.fontCss}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${w}px;height:${h}px;background:transparent;overflow:hidden}
body{font-family:'${theme.font}',sans-serif;position:relative}
.logo{position:absolute;top:${pad}px;left:${pad}px;max-width:${Math.round(w * 0.3)}px;max-height:${Math.round(h * 0.07)}px;object-fit:contain;filter:drop-shadow(0 2px 8px rgba(0,0,0,.45))}
.brand{position:absolute;top:${pad}px;left:${pad}px;font-weight:700;font-size:${Math.round(fontPx * 0.6)}px;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.55)}
.scrim{position:absolute;left:0;right:0;bottom:0;height:${Math.round(h * 0.36)}px;background:linear-gradient(to top,rgba(0,0,0,.62),rgba(0,0,0,0))}
.text{position:absolute;left:${pad}px;right:${pad}px;bottom:${Math.round(h * 0.1)}px;font-weight:700;font-size:${fontPx}px;line-height:1.08;letter-spacing:-0.02em;color:#fff;text-shadow:0 2px 12px rgba(0,0,0,.55)}
.bar{display:block;width:${Math.round(w * 0.14)}px;height:${Math.max(6, Math.round(w * 0.012))}px;background:${theme.accent};border-radius:6px;margin-bottom:${Math.round(fontPx * 0.35)}px}
</style></head><body>
${theme.logo ? `<img class="logo" src="${theme.logo}" alt="">` : `<div class="brand">${esc(theme.brandName)}</div>`}
${text ? `<div class="scrim"></div><div class="text"><span class="bar"></span>${esc(text)}</div>` : ""}
</body></html>`;
  const page = await pool.page(w, h);
  try {
    await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    return Buffer.from(await page.screenshot({ type: "png", omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } }));
  } finally {
    await pool.release(page);
  }
}
