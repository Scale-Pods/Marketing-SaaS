import { execFile } from "node:child_process";

export interface Tools {
  ffmpeg: string;
  ffprobe: string;
}

export function toolsFromEnv(env: NodeJS.ProcessEnv): Tools {
  const ffmpeg = env.FFMPEG_BIN || "ffmpeg";
  // ffprobe ships next to ffmpeg; FFPROBE_BIN overrides it.
  const guess = env.FFMPEG_BIN ? env.FFMPEG_BIN.replace(/ffmpeg(\.exe)?$/i, (m) => m.replace(/ffmpeg/i, "ffprobe")) : "ffprobe";
  return { ffmpeg, ffprobe: env.FFPROBE_BIN || guess };
}

const TIMEOUT_MS = 240_000;

function exec(bin: string, args: string[], timeout = TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        // Keep the last lines only: they name the problem, and never include the whole command or a path from a customer.
        const tail = String(stderr).split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);
        reject(new Error(`media tool failed: ${tail || err.message}`));
      } else resolve(String(stdout));
    });
  });
}

export const ffmpeg = (t: Tools, args: string[], timeout?: number) => exec(t.ffmpeg, ["-y", "-v", "error", "-nostdin", ...args], timeout);

export interface Probe {
  seconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

/** Real duration, size and whether there is an audio track. */
export async function probe(t: Tools, file: string): Promise<Probe> {
  const out = await exec(t.ffprobe, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], 60_000);
  const j = JSON.parse(out) as { streams?: { codec_type?: string; width?: number; height?: number }[]; format?: { duration?: string } };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const seconds = Number(j.format?.duration);
  if (!v || !Number.isFinite(seconds)) throw new Error("media tool failed: the file is not a video");
  return { seconds, width: v.width ?? 0, height: v.height ?? 0, hasAudio: Boolean(j.streams?.some((s) => s.codec_type === "audio")) };
}
