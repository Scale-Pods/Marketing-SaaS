import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAROUSEL_FPS, slideSeconds, type CarouselExport, type CarouselSlide } from "@growth-os/shared";
import type { BrowserPool } from "./browser";
import { slideHtml } from "./templates";
import type { CarouselTheme } from "./theme";

export interface RenderedCarousel {
  slides: { png: Buffer; mp4?: Buffer }[];
  pdf?: Buffer;
}

export interface CarouselRenderer {
  render(a: {
    outline: CarouselSlide[];
    theme: CarouselTheme;
    size: { width: number; height: number };
    exports: CarouselExport[];
    /** The slides become one video, so nothing on them asks to swipe. */
    joined?: boolean;
    /** Called after each slide, and now and then while one is being drawn (`part`: how far into the next one). */
    onProgress?: (done: number, total: number, stage: string, part?: number) => Promise<void>;
  }): Promise<RenderedCarousel>;
}

const FFMPEG_TIMEOUT_MS = 180_000;
/** A slide's video takes most of a minute: how far it is gets said a few times on the way. */
const REPORT_EVERY_FRAMES = 12;

function ffmpeg(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new Error(`video encoding failed: ${String(stderr).split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300)}`));
      else resolve();
    });
  });
}

/**
 * Renders a carousel: a PNG per slide (the final frame), optionally an MP4 per slide (every frame captured by
 * seeking the paused animations, then encoded with ffmpeg; no audio) and one PDF of all slides (for LinkedIn
 * document posts, built from the same PNGs so it matches exactly). Temporary frames are always deleted.
 */
export function carouselRenderer(pool: BrowserPool, opts: { ffmpegBin?: string } = {}): CarouselRenderer {
  const ffmpegBin = opts.ffmpegBin ?? "ffmpeg";
  return {
    async render({ outline, theme, size, exports, joined, onProgress }) {
      const wantMp4 = exports.includes("mp4");
      const out: RenderedCarousel = { slides: [] };
      const work = wantMp4 ? await mkdtemp(join(tmpdir(), "carousel-")) : null;
      try {
        for (const [index, slide] of outline.entries()) {
          const page = await pool.page(size.width, size.height);
          try {
            await page.setContent(slideHtml(slide, theme, { ...size, index, total: outline.length, joined }), { waitUntil: "load", timeout: 30_000 });
            await page.evaluate(() => document.fonts.ready.then(() => true));

            const seek = (s: number) => page.evaluate((t) => (window as unknown as { __seek: (x: number) => void }).__seek(t), s);
            const seconds = slideSeconds(slide);
            await seek(seconds);
            const png = Buffer.from(await page.screenshot({ type: "png", clip: { x: 0, y: 0, ...size } }));
            const entry: { png: Buffer; mp4?: Buffer } = { png };

            if (wantMp4 && work) {
              const frames = Math.max(1, Math.round(seconds * CAROUSEL_FPS));
              const dir = join(work, String(index));
              await mkdir(dir, { recursive: true });
              for (let i = 0; i < frames; i++) {
                if (i % REPORT_EVERY_FRAMES === 0 && i > 0) await onProgress?.(index, outline.length, "slides", i / frames);
                await seek(i / CAROUSEL_FPS);
                // Video frames are captured as high-quality JPEG: several times faster than PNG, invisible after H.264.
                await writeFile(join(dir, `f${String(i).padStart(4, "0")}.jpg`), await page.screenshot({ type: "jpeg", quality: 92, clip: { x: 0, y: 0, ...size } }));
              }
              const file = join(dir, "slide.mp4");
              await ffmpeg(ffmpegBin, [
                "-y", "-v", "error",
                "-framerate", String(CAROUSEL_FPS),
                "-i", join(dir, "f%04d.jpg"),
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20",
                "-threads", "2", "-movflags", "+faststart",
                file,
              ]);
              entry.mp4 = await readFile(file);
            }
            out.slides.push(entry);
          } finally {
            await pool.release(page);
          }
          await onProgress?.(index + 1, outline.length, "slides");
        }

        if (exports.includes("pdf")) {
          const page = await pool.page(size.width, size.height);
          try {
            const pages = out.slides
              .map((s) => `<div class="p"><img src="data:image/png;base64,${s.png.toString("base64")}"></div>`)
              .join("");
            await page.setContent(
              `<!DOCTYPE html><html><head><style>@page{size:${size.width}px ${size.height}px;margin:0}*{margin:0;padding:0}
               .p{width:${size.width}px;height:${size.height}px;page-break-after:always;overflow:hidden}.p:last-child{page-break-after:auto}
               img{display:block;width:100%;height:100%}</style></head><body>${pages}</body></html>`,
              { waitUntil: "load", timeout: 30_000 },
            );
            out.pdf = Buffer.from(await page.pdf({ width: `${size.width}px`, height: `${size.height}px`, printBackground: true, pageRanges: "" }));
          } finally {
            await pool.release(page);
          }
          await onProgress?.(outline.length, outline.length, "pdf");
        }
        return out;
      } finally {
        if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}
