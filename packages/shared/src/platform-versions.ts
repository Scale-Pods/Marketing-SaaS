/**
 * One idea for several platforms: the main post and a version of it for each other platform, with its own words and the
 * same pictures cut to its shape. Shared by the screens, the server and the worker. Pure rules, no database.
 */
import { PLATFORM_LIMITS, YOUTUBE_TITLE_MAX } from "./publishing";
import { PLATFORM_DEFAULT_RATIO, RATIO_VALUE, STUDIO_PLATFORMS, type StudioPlatformId, type StudioRatio } from "./studio";

export interface PostWords {
  /** The opening line. Carousels and videos have none of their own. */
  hook?: string;
  body?: string;
  hashtags?: string[];
  cta?: string;
}

export interface PlatformVersion extends PostWords {
  platform: StudioPlatformId;
  /** The shape its pictures are cut to. Only for AI pictures. */
  aspect_ratio?: StudioRatio;
  /** The saved post, once it was kept. */
  content_item_id?: string | null;
}

export type PostKind = "picture" | "slides" | "video";

/** Why a platform cannot take this post, or null when it can. `count`: pictures in the post. */
export function platformBlock(platform: StudioPlatformId, kind: PostKind, count = 1): string | null {
  const rule = PLATFORM_LIMITS[platform];
  if (kind === "video") return rule.allowedMedia.includes("video") ? null : `${rule.label} does not take videos.`;
  if (!rule.allowedMedia.includes("image")) return `${rule.label} takes videos only.`;
  return count > rule.maxMedia ? `${rule.label} takes at most ${rule.maxMedia} pictures in a post.` : null;
}

/** The shape to draw in, so that one picture can be cut for every platform picked. */
export function shapeFor(platforms: readonly StudioPlatformId[]): StudioRatio {
  if (platforms.length === 1) return PLATFORM_DEFAULT_RATIO[platforms[0]!];
  return platforms.includes("instagram") ? "4:5" : "1:1";
}

/** How much of a picture is left when it is cut from one shape to another. */
const kept = (from: StudioRatio, to: StudioRatio) => Math.min(RATIO_VALUE[from], RATIO_VALUE[to]) / Math.max(RATIO_VALUE[from], RATIO_VALUE[to]);
const MOST_IS_LEFT = 0.75;

/**
 * The shape a platform's copy of a picture is cut to. A cut that would lose too much is not made, and neither is one of
 * a picture made of words. Instagram refuses anything taller than 4:5, so there it is always cut.
 */
export function versionShape(platform: StudioPlatformId, drawn: StudioRatio, madeOfWords: boolean): StudioRatio {
  if (platform === "instagram" && RATIO_VALUE[drawn] < RATIO_VALUE["4:5"]) return "4:5";
  if (madeOfWords) return drawn;
  return [PLATFORM_DEFAULT_RATIO[platform], "1:1" as const].find((to) => kept(drawn, to) >= MOST_IS_LEFT) ?? drawn;
}

/** The text that is posted, put together as the database does it (post_caption). */
export function fullCaption(w: PostWords): string {
  const hook = (w.hook ?? "").trim();
  const body = (w.body ?? "").trim();
  const cta = (w.cta ?? "").trim();
  return [hook && !body.startsWith(hook) ? hook : "", body, cta && !body.includes(cta) ? cta : "", (w.hashtags ?? []).join(" ")].filter(Boolean).join("\n\n");
}

export const MAX_HASHTAGS: Record<StudioPlatformId, number> = { instagram: 8, linkedin: 3, facebook: 3, x: 2, youtube: 3 };

const tooLong = (w: PostWords, platform: StudioPlatformId) => fullCaption(w).length > PLATFORM_LIMITS[platform].captionMax;

/** Cut at the last full word, with an ellipsis. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  return `${(/\s/.test(cut) ? cut.replace(/\s+\S*$/, "") : cut).trim()}…`;
}

/**
 * Makes words the AI wrote fit a platform's limit: fewer hashtags first, then no call to action, then fewer sentences.
 * Only for the AI's own words: what a person typed is never shortened behind their back.
 */
/** Letters of any language with their marks (the vowel signs of Hindi, for one), numbers and _. */
export const HASHTAG = /^#[\p{L}\p{M}\p{N}_]{1,60}$/u;

/** A hashtag made from what someone or the AI wrote, or "" when nothing is left. */
export function cleanHashtag(raw: string): string {
  const word = raw.replace(/[^\p{L}\p{M}\p{N}_]/gu, "").slice(0, 60);
  return word ? `#${word}` : "";
}

export function fitWords(words: PostWords, platform: StudioPlatformId): PostWords {
  const w: PostWords = { ...words, hashtags: (words.hashtags ?? []).slice(0, MAX_HASHTAGS[platform]) };
  if (platform === "youtube") {
    // The first line is the video's title there.
    if (w.hook) w.hook = shorten(w.hook, YOUTUBE_TITLE_MAX);
    else if (w.body) {
      const [first = "", ...rest] = w.body.split("\n");
      w.body = [shorten(first, YOUTUBE_TITLE_MAX), ...rest].join("\n");
    }
  }
  while (tooLong(w, platform) && w.hashtags!.length > 0) w.hashtags = w.hashtags!.slice(0, -1);
  if (tooLong(w, platform)) w.cta = "";
  while (tooLong(w, platform)) {
    const shorter = (w.body ?? "").trim().replace(/(^|[.!?…]["')\]]?)\s+[^.!?…]*[.!?…]?["')\]]?$/u, "$1").trim();
    if (!shorter || shorter === (w.body ?? "").trim()) break;
    w.body = shorter;
  }
  if (tooLong(w, platform)) w.body = shorten(w.body ?? "", Math.max(0, PLATFORM_LIMITS[platform].captionMax - fullCaption({ ...w, body: "" }).length - 2));
  if (tooLong(w, platform)) w.hook = shorten(w.hook ?? "", PLATFORM_LIMITS[platform].captionMax - (w.body ? w.body.length + 2 : 0));
  return w;
}

/** The other platforms of a new post, ready for the server: known ones, once each, without the main one. */
export function otherPlatforms(main: StudioPlatformId, also: readonly string[]): StudioPlatformId[] {
  return STUDIO_PLATFORMS.filter((p) => p !== main && also.includes(p));
}

/** What was typed for some platforms, put into the versions that are there. Anything for another platform is an error. */
export function editVersions<T extends PlatformVersion>(versions: readonly T[], edits: readonly PlatformVersion[]): T[] {
  for (const e of edits) if (!versions.some((v) => v.platform === e.platform)) throw new Error(`This post has no version for ${PLATFORM_LIMITS[e.platform]?.label ?? e.platform}.`);
  return versions.map((v) => {
    const e = edits.find((x) => x.platform === v.platform);
    if (!e) return v;
    const { hook = v.hook, body = v.body, cta = v.cta, hashtags = v.hashtags } = e;
    return { ...v, hook, body, cta, hashtags };
  });
}
