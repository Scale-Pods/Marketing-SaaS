/** Platform rules the composer, the API and the publisher all share (pure data and checks, safe in the browser). */

export type PlatformKey = "instagram" | "facebook" | "linkedin" | "linkedin_page" | "youtube" | "x" | "tiktok" | "threads" | "pinterest";
export type MediaKindKey = "image" | "video" | "pdf";

export const SOCIAL_PLATFORM_LIST: readonly PlatformKey[] = [
  "instagram",
  "facebook",
  "linkedin",
  "linkedin_page",
  "youtube",
  "x",
  "tiktok",
  "threads",
  "pinterest",
];

interface PlatformLimit {
  label: string;
  /** Maximum caption length (for YouTube: the description; its first line is the title). */
  captionMax: number;
  /** The post cannot go out without at least one of these media kinds. */
  requiresMedia: boolean;
  allowedMedia: readonly MediaKindKey[];
  maxMedia: number;
}

export const PLATFORM_LIMITS: Record<PlatformKey, PlatformLimit> = {
  instagram: { label: "Instagram", captionMax: 2200, requiresMedia: true, allowedMedia: ["image", "video"], maxMedia: 10 },
  facebook: { label: "Facebook", captionMax: 63206, requiresMedia: false, allowedMedia: ["image", "video"], maxMedia: 10 },
  linkedin: { label: "LinkedIn", captionMax: 3000, requiresMedia: false, allowedMedia: ["image", "video", "pdf"], maxMedia: 9 },
  linkedin_page: { label: "LinkedIn Page", captionMax: 3000, requiresMedia: false, allowedMedia: ["image", "video", "pdf"], maxMedia: 9 },
  youtube: { label: "YouTube", captionMax: 5000, requiresMedia: true, allowedMedia: ["video"], maxMedia: 1 },
  x: { label: "X", captionMax: 280, requiresMedia: false, allowedMedia: ["image", "video"], maxMedia: 4 },
  tiktok: { label: "TikTok", captionMax: 2200, requiresMedia: true, allowedMedia: ["video"], maxMedia: 1 },
  threads: { label: "Threads", captionMax: 500, requiresMedia: false, allowedMedia: ["image", "video"], maxMedia: 10 },
  pinterest: { label: "Pinterest", captionMax: 500, requiresMedia: true, allowedMedia: ["image"], maxMedia: 1 },
};

/** One line about what a channel takes, built from the same rules the composer and publisher enforce. */
export function platformSummary(platform: PlatformKey): string {
  const rule = PLATFORM_LIMITS[platform];
  if (!rule) return "";
  const names = { image: "pictures", video: "video", pdf: "PDF" } as const;
  const media = rule.allowedMedia.map((m) => names[m]).join(", ");
  const files = rule.maxMedia === 1 ? "one file" : `up to ${rule.maxMedia} files`;
  return `${rule.requiresMedia ? "Needs" : "Takes"} ${media} (${files}) · text up to ${rule.captionMax.toLocaleString("en")} characters`;
}

/** YouTube takes the first line of the post as the video's title. */
export const YOUTUBE_TITLE_MAX = 100;

/** Where a video or PDF has to be the only file on the post. Instagram carousels may mix pictures and video. */
const NO_MIXING: ReadonlySet<PlatformKey> = new Set(["facebook", "linkedin", "linkedin_page", "x"]);

export type ContentCheck = { ok: true } | { ok: false; code: "PLATFORM_REJECTED" | "MEDIA_INVALID"; message: string };

/** Check a post against its platform before we ever call a provider. Failing here costs nothing and says why. */
export function validatePostContent(
  platform: PlatformKey,
  caption: string,
  media: readonly MediaKindKey[],
  options: Readonly<Record<string, unknown>> = {},
): ContentCheck {
  const rule = PLATFORM_LIMITS[platform];
  if (!rule) return { ok: false, code: "PLATFORM_REJECTED", message: "That platform is not supported." };
  const text = caption.trim();

  if (text.length === 0 && media.length === 0) {
    return { ok: false, code: "PLATFORM_REJECTED", message: "Add some text or media before posting." };
  }
  if (text.length > rule.captionMax) {
    return {
      ok: false,
      code: "PLATFORM_REJECTED",
      message: `${rule.label} allows at most ${rule.captionMax.toLocaleString("en")} characters. Yours is ${text.length.toLocaleString("en")}.`,
    };
  }
  if (rule.requiresMedia && media.length === 0) {
    return { ok: false, code: "MEDIA_INVALID", message: `${rule.label} posts need ${rule.allowedMedia.join(" or ")}. Add one and try again.` };
  }
  if (media.length > rule.maxMedia) {
    return { ok: false, code: "MEDIA_INVALID", message: `${rule.label} allows at most ${rule.maxMedia} file(s) per post.` };
  }
  const bad = media.find((m) => !rule.allowedMedia.includes(m));
  if (bad) {
    return { ok: false, code: "MEDIA_INVALID", message: `${rule.label} does not accept ${bad} files. Allowed: ${rule.allowedMedia.join(", ")}.` };
  }
  if (media.length > 1 && NO_MIXING.has(platform) && media.some((m) => m !== "image")) {
    return { ok: false, code: "MEDIA_INVALID", message: `${rule.label} takes a video or a PDF on its own. Keep just that file, or use only images.` };
  }
  if (platform === "instagram" && options.placement === "story" && media.length !== 1) {
    return { ok: false, code: "MEDIA_INVALID", message: "An Instagram Story holds one picture or one video. Keep one file, or post it to the feed." };
  }
  if (platform === "youtube" && (text.split("\n")[0] ?? "").trim().length > YOUTUBE_TITLE_MAX) {
    return { ok: false, code: "PLATFORM_REJECTED", message: `YouTube uses the first line as the video's title: keep that line to ${YOUTUBE_TITLE_MAX} characters or fewer.` };
  }
  return { ok: true };
}

/**
 * Whether a file was made by AI, from where our own studios keep it. A video may be made of moving slides, which are not
 * AI pictures: `video` is then its video job, to look up.
 */
export function aiFile(path: string): { ai: true } | { ai: false; video?: string } {
  const [, folder, id] = /^org\/[^/]+\/brand\/[^/]+\/(studio|video)\/([^/]+)\//.exec(path) ?? [];
  if (folder === "studio") return { ai: true };
  return folder === "video" ? { ai: false, video: id } : { ai: false };
}
