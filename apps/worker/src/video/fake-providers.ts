import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClipRequest, MusicProvider, SpeechProvider, VideoProvider } from "@growth-os/ai";
import { ffmpeg, type Tools } from "./ffmpeg";

/**
 * Stand-ins for the paid video, voice and music services, for local development and tests. They make REAL files with
 * ffmpeg (a test pattern with a tone, a spoken-length tone, a music-length tone), so the whole pipeline (storage, joining,
 * overlays, audio mix) runs for free. Never used in production: the worker refuses VIDEO_PROVIDER=fake there.
 */
export function fakeVideoProvider(tools: Tools, opts: { failOnCall?: number[]; polls?: number } = {}): VideoProvider & { calls: number } {
  const ops = new Map<string, ClipRequest>();
  let polls = 0;
  const p = {
    calls: 0,
    async start(req: ClipRequest) {
      p.calls++;
      if (opts.failOnCall?.includes(p.calls)) throw new Error("fake provider: this call was set to fail");
      const id = `fake/operations/${p.calls}`;
      ops.set(id, req);
      return id;
    },
    async poll(op: string) {
      polls++;
      return polls % ((opts.polls ?? 1) + 1) === 0 ? { done: true, uri: `fake://${op}` } : { done: false };
    },
    async download(uri: string) {
      const req = ops.get(uri.replace("fake://", ""));
      if (!req) throw new Error("fake provider: unknown clip");
      const [w, h] = req.aspectRatio === "9:16" ? [720, 1280] : [1280, 720];
      const dir = await mkdtemp(join(tmpdir(), "fakeclip-"));
      try {
        const out = join(dir, "clip.mp4");
        await ffmpeg(tools, [
          "-f", "lavfi", "-i", `testsrc2=size=${w}x${h}:rate=24`,
          "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000",
          "-t", String(req.seconds), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
        ]);
        return new Uint8Array(await readFile(out));
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
  return p;
}

async function tone(tools: Tools, seconds: number, hz: number, ext: "wav"): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), "faketone-"));
  try {
    const out = join(dir, `tone.${ext}`);
    await ffmpeg(tools, ["-f", "lavfi", "-i", `sine=frequency=${hz}:sample_rate=24000:duration=${seconds}`, "-ac", "1", out]);
    return new Uint8Array(await readFile(out));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function fakeSpeechProvider(tools: Tools): SpeechProvider {
  return {
    async speak({ script }) {
      const words = script.trim().split(/\s+/).filter(Boolean).length;
      return { wav: await tone(tools, Math.max(1, Math.round(words / 2.4)), 220, "wav"), tokens: Math.ceil(script.length / 4) };
    },
  };
}

export function fakeMusicProvider(tools: Tools): MusicProvider {
  return {
    async compose() {
      return { audio: await tone(tools, 8, 110, "wav"), ext: "wav" };
    },
  };
}
