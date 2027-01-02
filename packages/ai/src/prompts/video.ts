import { SHOT_SECONDS, shotProblem, type BrandContext, type ShotSeconds, type StudioPlatformId, type VideoType } from "@growth-os/shared";
import { wrapUntrusted } from "../gateway";
import { JSON_ONLY, cap, languageShape, requestPart, requestRule, sameLanguageRule, systemFor, type Prompt } from "./common";
import { findUnapprovedStatistics } from "./facts";
import { readHashtags, readVersions, versionRules, versionShapeJson, type VersionWords } from "./versions";

export interface StoryboardInput {
  topic: string;
  platform: string;
  /** The other platforms its caption is also written for. */
  also?: readonly StudioPlatformId[];
  type: VideoType;
  shotCount: number;
  seconds: ShotSeconds;
  voiceover: boolean;
  /** Where the idea came from (trend, strategy item). Untrusted. */
  sourceText?: string | null;
  /** What the customer asked for on the Create screen, and the idea they picked. Untrusted. */
  request?: string | null;
}

/** Spoken words per second for a calm voiceover (used to size the script to the video). */
const WORDS_PER_SECOND = 2.4;

export function buildStoryboardPrompt(ctx: BrandContext, input: StoryboardInput): Prompt {
  const total = input.shotCount * input.seconds;
  const maxWords = Math.floor(total * WORDS_PER_SECOND);
  const system = systemFor(`You plan short social videos for ${ctx.name} and write one filmable scene per shot.`, ctx, [
    `Write exactly ${input.shotCount} shots, each ${input.seconds} seconds. They tell one story: ${input.type.arc}`,
    'Write each scene as ONE plain paragraph of 2 to 4 sentences, in this order: the camera and shot size, the subject, the one clear action, the setting, the mood. Physical things a camera can film.',
    "Every shot stands alone: never rely on a face or a person looking the same from shot to shot, and never refer to another shot.",
    'A scene NEVER asks for words, letters, signs, captions, logos, numbers on screen or anyone speaking. The video model cannot spell. Words go in "on_screen_text".',
    "A scene never names colours for brand elements or a brand, a product name or a competitor.",
    '"on_screen_text" is at most 6 words in the brand voice, or an empty string when a shot needs no words. Use a number only if it appears in the approved facts.',
    input.voiceover
      ? `Write "voiceover_script": calm, plain sentences read aloud over the whole video, at most ${maxWords} words in total, no stage directions or sound effects.`
      : '"voiceover_script" is an empty string.',
    `Also write "title" (at most 8 words), "caption" (2 to 3 short sentences for ${input.platform}) and up to 5 "hashtags" starting with #.`,
    "Never use a banned word.",
    ...requestRule(input.request),
    ...(input.request ? ['"scene" is read by the camera, not by the public: write every scene in English, whatever language the rest is in.'] : []),
    ...versionRules(input.also ?? [], "text"),
    ...sameLanguageRule(input.request, input.also ?? []),
    JSON_ONLY,
  ]);
  const shape = `{${languageShape(input.request)}"title":"","caption":"","hashtags":["#"],"voiceover_script":"","shots":[{"seconds":${input.seconds},"scene":"","on_screen_text":""}]${versionShapeJson(input.also ?? [], "text")}}`;
  const user = [
    `Video type: ${input.type.label}.`,
    `Topic:\n${wrapUntrusted("topic", cap(input.topic, 1000))}`,
    requestPart(input.request),
    input.sourceText ? `Where the idea came from:\n${wrapUntrusted("source", cap(input.sourceText, 3000))}` : "",
    `Reply in this JSON shape with exactly ${input.shotCount} shots: ${shape}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

export interface Storyboard {
  title: string;
  caption: string;
  hashtags: string[];
  voiceoverScript: string;
  shots: { seconds: ShotSeconds; scene: string; onScreenText: string }[];
  versions: VersionWords;
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Remove invented figures from one short line (only the figure goes; a caption cannot lose a whole sentence). */
function stripFigures(text: string, ctx: BrandContext): string {
  let t = text;
  for (const bad of findUnapprovedStatistics(text, ctx)) t = t.split(bad).join("");
  return t.replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?])/g, "$1").trim();
}

/**
 * Check the model's storyboard. Throws (so the gateway retries once) when a scene breaks the rules: asks for words in the
 * picture, is too short, still has a placeholder, or the shot count is wrong. Lengths are forced to 4, 6 or 8 seconds.
 */
export function validateStoryboard(value: unknown, input: { shotCount: number; seconds: ShotSeconds; voiceover: boolean; also?: readonly StudioPlatformId[] }, ctx: BrandContext): Storyboard {
  const v = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(v.shots) || v.shots.length !== input.shotCount) throw new Error(`expected exactly ${input.shotCount} shots`);
  const shots = v.shots.map((raw, i) => {
    const s = (raw ?? {}) as Record<string, unknown>;
    const scene = str(s.scene, 900).replace(/\s+/g, " ");
    const problem = shotProblem(scene);
    if (problem) throw new Error(`shot ${i + 1}: ${problem}`);
    const asked = Number(s.seconds);
    const seconds = ((SHOT_SECONDS as readonly number[]).includes(asked) ? asked : input.seconds) as ShotSeconds;
    return { seconds, scene, onScreenText: stripFigures(str(s.on_screen_text, 60), ctx) };
  });
  const caption = str(v.caption, 2200);
  if (!caption) throw new Error("no caption");
  return {
    title: str(v.title, 80),
    caption: stripFigures(caption, ctx),
    hashtags: readHashtags(v.hashtags, 5),
    voiceoverScript: input.voiceover ? stripFigures(str(v.voiceover_script, 1500), ctx) : "",
    shots,
    versions: readVersions(v.versions, input.also ?? [], "text"),
  };
}
