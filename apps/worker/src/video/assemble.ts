import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpeg, probe, type Tools } from "./ffmpeg";

export interface AssembleShot {
  /** The shot as an MP4 (from the video model, or a rendered slide). */
  clip: Buffer;
  seconds: number;
  /** A transparent PNG with the logo and the shot's on-screen words, or null. */
  overlay: Buffer | null;
}

export interface Assembled {
  video: Buffer;
  thumb: Buffer;
  seconds: number;
  width: number;
  height: number;
}

const FPS = 30;
/** Level of the clip's own sound (ambience) and of the music bed, under the voiceover. */
const NATIVE_VOLUME = 0.35;
const MUSIC_VOLUME = 0.4;

/** Output size for a ratio at a resolution (720p / 1080p / 4k are the short side). */
export function outputSize(ratio: "9:16" | "16:9" | "4:5" | "1:1", resolution: "720p" | "1080p" | "4k"): { width: number; height: number } {
  const short = resolution === "720p" ? 720 : resolution === "1080p" ? 1080 : 2160;
  if (ratio === "9:16") return { width: short, height: Math.round((short * 16) / 9 / 2) * 2 };
  if (ratio === "16:9") return { width: Math.round((short * 16) / 9 / 2) * 2, height: short };
  if (ratio === "4:5") return { width: short, height: Math.round((short * 5) / 4 / 2) * 2 };
  return { width: short, height: short };
}

/**
 * Join shots into one video:
 *  1. each shot is scaled and cropped to the exact size, set to 30 fps, trimmed (or its last frame held) to its length,
 *     with the overlay faded in, and given an audio track (its own sound, or silence) so every piece matches;
 *  2. the pieces are joined without re-encoding;
 *  3. the voiceover and music bed are mixed in: the music ducks under the voice, and the sound is cut or padded to the
 *     video's real length, so audio can never run past (or stop short of) the picture.
 */
export async function assembleVideo(a: {
  tools: Tools;
  size: { width: number; height: number };
  shots: AssembleShot[];
  voice?: Buffer | null;
  music?: { audio: Buffer; ext: "wav" | "mp3" } | null;
}): Promise<Assembled> {
  if (a.shots.length === 0) throw new Error("There are no shots to join.");
  const dir = await mkdtemp(join(tmpdir(), "video-"));
  const { width: W, height: H } = a.size;
  try {
    const segments: string[] = [];
    for (const [i, s] of a.shots.entries()) {
      const base = join(dir, String(i));
      await mkdir(base, { recursive: true });
      const input = join(base, "in.mp4");
      await writeFile(input, s.clip);
      const seg = join(base, "seg.mp4");
      const hasAudio = (await probe(a.tools, input)).hasAudio;
      const args = ["-i", input];
      let ovIndex = -1;
      if (s.overlay) {
        const png = join(base, "overlay.png");
        await writeFile(png, s.overlay);
        args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.seconds), "-i", png);
        ovIndex = 1;
      }
      const v =
        `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${FPS},tpad=stop_mode=clone:stop_duration=${s.seconds},trim=duration=${s.seconds},setpts=PTS-STARTPTS[v0]` +
        (ovIndex >= 0 ? `;[${ovIndex}:v]format=rgba,fade=t=in:st=0.3:d=0.4:alpha=1[ov];[v0][ov]overlay=0:0:format=auto[vout]` : `;[v0]null[vout]`);
      const aud = hasAudio
        ? `;[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${s.seconds},atrim=duration=${s.seconds},asetpts=PTS-STARTPTS[aout]`
        : `;anullsrc=r=48000:cl=stereo,atrim=duration=${s.seconds},asetpts=PTS-STARTPTS[aout]`;
      await ffmpeg(a.tools, [
        ...args,
        "-filter_complex", v + aud,
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
        "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
        "-t", String(s.seconds),
        seg,
      ]);
      segments.push(seg);
    }

    const list = join(dir, "list.txt");
    await writeFile(list, segments.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"));
    const joined = join(dir, "joined.mp4");
    await ffmpeg(a.tools, ["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined]);
    const dur = (await probe(a.tools, joined)).seconds;

    const final = join(dir, "final.mp4");
    const extra: string[] = [];
    let voiceIdx = -1;
    let musicIdx = -1;
    if (a.voice) {
      const p = join(dir, "voice.wav");
      await writeFile(p, a.voice);
      extra.push("-i", p);
      voiceIdx = 1;
    }
    if (a.music) {
      const p = join(dir, `music.${a.music.ext}`);
      await writeFile(p, a.music.audio);
      extra.push("-i", p);
      musicIdx = voiceIdx >= 0 ? 2 : 1;
    }
    if (voiceIdx < 0 && musicIdx < 0) {
      await ffmpeg(a.tools, ["-i", joined, "-c", "copy", "-movflags", "+faststart", final]);
    } else {
      const parts: string[] = [`[0:a]volume=${NATIVE_VOLUME}[nat]`];
      const mix: string[] = ["[nat]"];
      if (voiceIdx >= 0) {
        parts.push(`[${voiceIdx}:a]aresample=48000,aformat=channel_layouts=stereo[vo0]`);
        if (musicIdx >= 0) parts.push("[vo0]asplit=2[vo][vokey]");
        else parts.push("[vo0]anull[vo]");
      }
      if (musicIdx >= 0) {
        // The bed is looped to the video's length, lowered, and ducked while the voice speaks.
        parts.push(`[${musicIdx}:a]aresample=48000,aformat=channel_layouts=stereo,aloop=loop=-1:size=2147483647,volume=${MUSIC_VOLUME}[mus]`);
        if (voiceIdx >= 0) parts.push("[mus][vokey]sidechaincompress=threshold=0.03:ratio=10:attack=20:release=500[musd]");
        else parts.push("[mus]anull[musd]");
        mix.push("[musd]");
      }
      if (voiceIdx >= 0) mix.push("[vo]");
      parts.push(`${mix.join("")}amix=inputs=${mix.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${dur},atrim=duration=${dur},asetpts=PTS-STARTPTS[amixed]`);
      await ffmpeg(a.tools, [
        "-i", joined, ...extra,
        "-filter_complex", parts.join(";"),
        "-map", "0:v", "-map", "[amixed]",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", String(dur), "-movflags", "+faststart",
        final,
      ]);
    }

    const thumbPath = join(dir, "thumb.jpg");
    await ffmpeg(a.tools, ["-ss", String(Math.min(0.8, dur / 2)), "-i", final, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", thumbPath]);
    const out = await probe(a.tools, final);
    return { video: await readFile(final), thumb: await readFile(thumbPath), seconds: Math.round(out.seconds * 100) / 100, width: out.width, height: out.height };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
