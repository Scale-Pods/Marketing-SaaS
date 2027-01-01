import { MAX_HASHTAGS, PLATFORM_LIMITS, YOUTUBE_TITLE_MAX, type PostWords, type StudioPlatformId } from "@growth-os/shared";

/** "full": opening line, text, hashtags and call to action (pictures). "text": text and hashtags (carousels, videos). */
type Parts = "full" | "text";

const HOW_TO_WRITE: Record<StudioPlatformId, string> = {
  instagram: "the first line stops the scroll, then short lines, warm and direct",
  linkedin: "a point of view or a lesson for people at work; the first two lines carry the point, then short paragraphs",
  facebook: "friendly and conversational, two or three short sentences people want to answer",
  x: "one sharp thought, nothing else",
  youtube: "describes what the viewer will see and why it is worth their time",
};

/** The rules for writing the same idea again for each other platform. Empty when there are none. */
export function versionRules(platforms: readonly StudioPlatformId[], parts: Parts): string[] {
  if (platforms.length === 0) return [];
  return [
    `Also write "versions": the same idea for ${platforms.map((p) => PLATFORM_LIMITS[p].label).join(", ")}. Write each one afresh the way people write there; do not repeat or trim the main text. Same facts, same brand voice, same rules.`,
    ...platforms.map((p) => {
      const title = p === "youtube" ? ` The ${parts === "full" ? "hook" : "first line of the body"} is the video's title: at most ${YOUTUBE_TITLE_MAX} characters.` : "";
      return `${PLATFORM_LIMITS[p].label} ("${p}"): ${HOW_TO_WRITE[p]}. Everything together at most ${Math.min(PLATFORM_LIMITS[p].captionMax, 2200)} characters, hashtags included, and at most ${MAX_HASHTAGS[p]} hashtags.${title}`;
    }),
  ];
}

/** The piece of the JSON shape to add (starts with a comma), or nothing. */
export function versionShapeJson(platforms: readonly StudioPlatformId[], parts: Parts): string {
  if (platforms.length === 0) return "";
  const one = parts === "full" ? '{"hook":"","body":"","hashtags":["#"],"cta":""}' : '{"body":"","hashtags":["#"]}';
  return `,"versions":{${platforms.map((p) => `"${p}":${one}`).join(",")}}`;
}

/** Room for the answer: a version is about as long as a post. */
export const VERSION_TOKENS = 500;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function readHashtags(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((h): h is string => typeof h === "string")
    .map((h) => "#" + h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, ""))
    .filter((h) => h.length > 1)
    .slice(0, max);
}

export type VersionWords = Partial<Record<StudioPlatformId, PostWords>>;

/** The versions out of the model's answer. Throws (so the gateway retries once) when one that was asked for is missing. */
export function readVersions(value: unknown, platforms: readonly StudioPlatformId[], parts: Parts): VersionWords {
  const all = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const out: VersionWords = {};
  for (const p of platforms) {
    const v = (all[p] && typeof all[p] === "object" ? all[p] : {}) as Record<string, unknown>;
    const body = text(v.body, 3000);
    const hook = parts === "full" ? text(v.hook, 300) : "";
    if (!body && !hook) throw new Error(`the version for ${p} is missing`);
    out[p] = parts === "full" ? { hook, body, hashtags: readHashtags(v.hashtags, MAX_HASHTAGS[p]), cta: text(v.cta, 300) } : { body, hashtags: readHashtags(v.hashtags, MAX_HASHTAGS[p]) };
  }
  return out;
}
