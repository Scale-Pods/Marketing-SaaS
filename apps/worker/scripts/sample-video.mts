// Makes a short sample video from the FREE fake providers (test pattern footage) with the brand overlay, voice and music,
// and saves the video plus a still frame, so the look of the logo, on-screen words and layout can be checked by eye.
//   pnpm --filter @growth-os/worker sample:video [output-folder]
// No cost, no network. Needs Chrome and ffmpeg on this machine.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBrandContext } from "../../../packages/shared/src/brandContext.ts";

const { BrowserPool } = await import("../src/render/browser.ts");
const { carouselTheme } = await import("../src/render/theme.ts");
const { assembleVideo, outputSize } = await import("../src/video/assemble.ts");
const { overlayPng } = await import("../src/video/overlay.ts");
const { fakeMusicProvider, fakeSpeechProvider, fakeVideoProvider } = await import("../src/video/fake-providers.ts");
const { ffmpeg, toolsFromEnv } = await import("../src/video/ffmpeg.ts");

const out = process.argv[2] ?? ".";
mkdirSync(out, { recursive: true });
const tools = toolsFromEnv(process.env);
const ctx = buildBrandContext({
  brand: { id: "b", org_id: "o", name: "Northwind Coffee", status: "active", created_at: "", updated_at: "" } as never,
  kit: { colors: { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" } } as never,
});
const theme = carouselTheme(ctx, { fontsDir: join(process.cwd(), "assets", "fonts") });
const pool = new BrowserPool(process.env, { info() {}, warn() {}, error() {} });
try {
  const size = outputSize("9:16", "720p");
  const provider = fakeVideoProvider(tools);
  const texts = ["Fresh beans every morning", "Roasted in small batches", ""];
  const shots = [];
  for (const text of texts) {
    const op = await provider.start({ engine: "gemini-omni-1.2-flash", resolution: "720p", prompt: "x", negative: "", aspectRatio: "9:16", seconds: 4 });
    let uri: string | undefined;
    for (let i = 0; i < 4 && !uri; i++) uri = (await provider.poll(op)).uri;
    shots.push({ clip: Buffer.from(await provider.download(uri!)), seconds: 4, overlay: await overlayPng(pool, theme, size, text) });
  }
  const voice = await fakeSpeechProvider(tools).speak({ script: "Fresh beans, roasted in small batches, brewed better.", voice: "Charon" });
  const music = await fakeMusicProvider(tools).compose({ prompt: "calm" });
  const v = await assembleVideo({ tools, size, shots, voice: Buffer.from(voice.wav), music: { audio: Buffer.from(music.audio), ext: music.ext } });
  const file = join(out, "sample-video.mp4");
  writeFileSync(file, v.video);
  await ffmpeg(tools, ["-ss", "1.5", "-i", file, "-frames:v", "1", join(out, "sample-video-frame.png")]);
  process.stdout.write(`video: ${v.seconds}s ${v.width}x${v.height}, saved ${file}\n`);
} finally {
  await pool.close();
}
