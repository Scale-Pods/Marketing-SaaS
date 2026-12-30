/**
 * The weekly content batch ("make this week's posts from the approved calendar"). Pure rules shared by the screen,
 * the server and the tests (safe in the browser).
 */
import { PLATFORM_DEFAULT_RATIO, type StudioPlatformId, type StudioRatio } from "./studio";

/** Most posts one batch may make, so a click can never run up a large bill. */
export const BATCH_MAX_ITEMS = 14;
/** Slides for a carousel made by the batch. */
export const BATCH_CAROUSEL_SLIDES = 5;
export const BATCH_MODES = ["images", "caption"] as const;
export type BatchMode = (typeof BATCH_MODES)[number];

export interface CalendarItemLike {
  scheduled_date?: string | null;
  platform?: string | null;
  content_type?: string | null;
  title?: string | null;
  hook?: string | null;
}

export interface BatchItem {
  calendarIndex: number;
  title: string;
  date: string | null;
  platform: StudioPlatformId;
  postType: "single" | "carousel";
  aspectRatio: StudioRatio;
}

export interface SkippedItem {
  calendarIndex: number;
  title: string;
  reason: string;
}

const PLATFORM_ALIASES: Record<string, StudioPlatformId> = {
  instagram: "instagram",
  ig: "instagram",
  linkedin: "linkedin",
  linkedin_page: "linkedin",
  facebook: "facebook",
  fb: "facebook",
  x: "x",
  twitter: "x",
  youtube: "youtube",
};

export function normalizePlatform(raw: string | null | undefined): StudioPlatformId | null {
  const k = (raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return PLATFORM_ALIASES[k] ?? null;
}

const VIDEO = /video|reel|short|live|tiktok/i;

/** Whether a planned post is a video, from the type written in the plan. */
export const isVideoPost = (contentType: string | null | undefined): boolean => VIDEO.test(contentType ?? "");

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Which calendar items a batch makes. By default: items dated from `today` for the next 7 days. When `indexes` are
 * given, exactly those items (the customer ticked them). Video is never made automatically (credit safety), unknown
 * platforms are skipped, and anything over BATCH_MAX_ITEMS is skipped with a reason.
 */
export function selectBatchItems(
  calendar: CalendarItemLike[],
  opts: { today: string; days?: number; indexes?: number[] },
): { items: BatchItem[]; skipped: SkippedItem[] } {
  const days = opts.days ?? 7;
  const end = addDays(opts.today, days - 1);
  const items: BatchItem[] = [];
  const skipped: SkippedItem[] = [];
  const chosen = opts.indexes ? [...new Set(opts.indexes)].sort((a, b) => a - b) : calendar.map((_, i) => i);

  for (const i of chosen) {
    const c = calendar[i];
    if (!c) continue;
    const title = (c.title ?? "").trim() || `Calendar item ${i + 1}`;
    const date = c.scheduled_date ?? null;
    if (!opts.indexes && (!date || date < opts.today || date > end)) continue;
    if (isVideoPost(c.content_type)) {
      skipped.push({ calendarIndex: i, title, reason: "Video is never made automatically. Make it in Video Studio." });
      continue;
    }
    const platform = normalizePlatform(c.platform);
    if (!platform) {
      skipped.push({ calendarIndex: i, title, reason: `The platform "${(c.platform ?? "").slice(0, 30)}" is not supported yet.` });
      continue;
    }
    if (items.length >= BATCH_MAX_ITEMS) {
      skipped.push({ calendarIndex: i, title, reason: `One batch makes at most ${BATCH_MAX_ITEMS} posts.` });
      continue;
    }
    items.push({
      calendarIndex: i,
      title,
      date,
      platform,
      postType: /carousel/i.test(c.content_type ?? "") ? "carousel" : "single",
      aspectRatio: PLATFORM_DEFAULT_RATIO[platform],
    });
  }
  return { items, skipped };
}

/** How many pictures a batch makes (used for the price shown first). */
export function batchImageCount(items: BatchItem[], mode: BatchMode): { singles: number; carouselSlides: number } {
  if (mode === "caption") return { singles: 0, carouselSlides: 0 };
  return {
    singles: items.filter((i) => i.postType === "single").length,
    carouselSlides: items.filter((i) => i.postType === "carousel").length * BATCH_CAROUSEL_SLIDES,
  };
}
