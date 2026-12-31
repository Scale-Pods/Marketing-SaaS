import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { buildBrandContext, type CarouselSlide } from "@growth-os/shared";
import { BrowserPool, chromePath } from "../src/render/browser";
import { carouselRenderer } from "../src/render/carousel";
import { carouselTheme, contrast } from "../src/render/theme";
import { esc, slideHtml } from "../src/render/templates";

const quietLog = { info() {}, warn() {}, error() {} };
const fontsDir = join(__dirname, "..", "assets", "fonts");

function ctx(colors: Record<string, string>, extra: Record<string, unknown> = {}) {
  return buildBrandContext({
    brand: { id: "b", org_id: "o", name: "Northwind Coffee", status: "active", created_at: "", updated_at: "" },
    kit: { colors: { accent: "#000000", text: "#FFFFFF", ...colors }, fonts: { heading: "Comic Sans", body: "Inter" } } as never,
    profile: { social_handles: { instagram: "@northwind" }, ...extra } as never,
  });
}

const outline: CarouselSlide[] = [
  { type: "cover", eyebrow: "Winter roast", headline: "Three ways to\nbrew it better", subhead: "A two-minute guide." },
  { type: "step", label: "STEP 1", heading: "Grind fresh", items: [{ heading: "Burr grinder", body: "Even grounds, even taste." }, { heading: "Just before brewing", body: "Aroma fades fast." }] },
  { type: "cta", eyebrow: "Try it", headline: "<script>alert(1)</script> Visit\nthe shop", action: "Book a tasting" },
];

// ---- theme: brand colours only, checked; unreadable accents replaced; fonts from the curated list --------------
{
  const t = carouselTheme(ctx({ primary: "#C8102E", secondary: "#F2A900", background: "#1B1B1B" }), { fontsDir });
  assert.equal(t.accent, "#C8102E");
  assert.equal(t.dark, true);
  assert.equal(t.text, "#F5F7FB", "light text on a dark background");
  assert.equal(t.font, "Inter", "a font outside the curated list falls back");
  assert.match(t.fontCss, /data:font\/woff2;base64,/, "fonts are inlined (no network)");
  const light = carouselTheme(ctx({ primary: "#FFFFFF", secondary: "#0055FF", background: "#FFFFFF" }), { fontsDir });
  assert.equal(light.accent, "#0055FF", "an accent that vanishes into the background is swapped");
  assert.equal(light.text, "#0A0D14");
  assert.ok(contrast(light.accent, light.background) >= 1.6);
  const bad = carouselTheme(ctx({ primary: "red;}</style><script>", background: "url(http://x)" }), { fontsDir });
  assert.match(bad.accent, /^#[0-9a-f]{6}$/i, "a non-hex colour is never used");
  assert.match(bad.background, /^#[0-9a-f]{6}$/i);
}

// ---- templates escape every piece of text -----------------------------------------------------------------------
{
  const t = carouselTheme(ctx({ primary: "#C8102E", background: "#1B1B1B" }), { fontsDir });
  const html = slideHtml(outline[2]!, t, { width: 1080, height: 1350, index: 2, total: 3 });
  assert.ok(!html.includes("<script>alert(1)"), "customer text cannot become markup");
  assert.ok(html.includes(esc("<script>alert(1)</script>")));
  const cover = { width: 1080, height: 1350, index: 0, total: 3 };
  assert.ok(slideHtml(outline[0]!, t, cover).includes(">Swipe ") && !slideHtml(outline[0]!, t, { ...cover, joined: true }).includes(">Swipe "), "a video does not ask to swipe");
  assert.ok(!/https?:\/\//.test(html.replace(/data:[^"')]+/g, "")), "no external address anywhere in a slide");
}

async function main() {
  if (!existsSync(chromePath(process.env))) {
    process.stdout.write("- render tests skipped (no Chrome on this machine; set CHROME_BIN)\n");
    return;
  }
  const pool = new BrowserPool(process.env, quietLog);
  try {
    const theme = carouselTheme(ctx({ primary: "#C8102E", secondary: "#F2A900", background: "#1B1B1B" }), { fontsDir });
    const r = carouselRenderer(pool, { ffmpegBin: process.env.FFMPEG_BIN });
    const progress: string[] = [];
    // MP4 capture is slow (every frame), so it runs only when asked: RENDER_TEST_MP4=1
    const withMp4 = process.env.RENDER_TEST_MP4 === "1";
    const out = await r.render({ outline, theme, size: { width: 1080, height: 1350 }, exports: withMp4 ? ["png", "pdf", "mp4"] : ["png", "pdf"], onProgress: async (d, t, s) => void progress.push(`${s}:${d}/${t}`) });
    if (process.env.RENDER_TEST_OUT) {
      const { writeFileSync } = await import("node:fs");
      out.slides.forEach((s, i) => writeFileSync(join(process.env.RENDER_TEST_OUT!, `slide-${i + 1}.png`), s.png));
      if (out.slides[0]?.mp4) writeFileSync(join(process.env.RENDER_TEST_OUT!, "slide-1.mp4"), out.slides[0].mp4);
    }

    // the big number counts up while the slide plays, and ends exactly as written
    {
      const page = await pool.page(1080, 1350);
      try {
        const slide: CarouselSlide = { type: "stat", eyebrow: "Saved", value: "1,250+ hrs", label: "of manual work a year" };
        await page.setContent(slideHtml(slide, theme, { width: 1080, height: 1350, index: 1, total: 3 }), { waitUntil: "load" });
        const at = (s: number) => page.evaluate((t) => ((window as unknown as { __seek: (x: number) => void }).__seek(t), document.querySelector(".stat")!.textContent), s);
        assert.equal(await at(0), "0+ hrs");
        const middle = await at(0.7);
        assert.ok(middle !== "0+ hrs" && middle !== "1,250+ hrs" && /^[\d,]+\+ hrs$/.test(middle!), `counting: ${middle}`);
        assert.equal(await at(3.4), "1,250+ hrs");
      } finally {
        await pool.release(page);
      }
    }

    assert.equal(out.slides.length, 3);
    for (const s of out.slides) {
      const m = await sharp(s.png).metadata();
      assert.equal(m.width, 1080);
      assert.equal(m.height, 1350);
      if (withMp4) {
        assert.ok(s.mp4 && s.mp4.length > 1000, "an MP4 per slide");
        assert.equal(s.mp4!.subarray(4, 8).toString(), "ftyp", "a real MP4 file");
      }
    }
    assert.ok(out.pdf && out.pdf.subarray(0, 4).toString() === "%PDF");
    assert.equal((out.pdf!.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length, 3, "one PDF page per slide");
    assert.deepEqual(progress, ["slides:1/3", "slides:2/3", "slides:3/3", "pdf:3/3"]);

    // The same slide renders the same pixels every time (deterministic capture)
    const again = await r.render({ outline: [outline[0]!, outline[1]!, outline[2]!], theme, size: { width: 1080, height: 1350 }, exports: ["png"] });
    const [a, b] = await Promise.all([sharp(out.slides[0]!.png).raw().toBuffer(), sharp(again.slides[0]!.png).raw().toBuffer()]);
    assert.ok(a.equals(b), "identical pixels for the same slide");

    // A square carousel has square slides
    const sq = await r.render({ outline, theme, size: { width: 1080, height: 1080 }, exports: ["png"] });
    assert.equal((await sharp(sq.slides[0]!.png).metadata()).height, 1080);

    // The page cannot reach the network, even if something tried
    const page = await pool.page(400, 400);
    try {
      const blocked = await page.evaluate(() => fetch("http://example.com/").then(() => "reached", () => "blocked"));
      assert.equal(blocked, "blocked", "network requests are refused inside the renderer");
    } finally {
      await pool.release(page);
    }
  } finally {
    await pool.close();
  }
  process.stdout.write("✓ carousel render tests PASSED (real Chrome + ffmpeg)\n");
}

main().catch((e) => {
  process.stderr.write(String(e?.stack ?? e) + "\n");
  process.exit(1);
});
