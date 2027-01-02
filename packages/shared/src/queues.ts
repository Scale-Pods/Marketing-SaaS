import { z } from "zod";
import { QUEUE_NAMES } from "./constants";

/**
 * Payloads carry ids only. A handler reloads the row, re-checks the org and status,
 * and never trusts anything else that travelled through the queue.
 */
export const jobPayloadSchema = z.object({ jobId: z.string().uuid() });
export type JobPayload = z.infer<typeof jobPayloadSchema>;

/** Publishing queues carry the id of a row in `scheduled_posts`. */
export const postPayloadSchema = z.object({ postId: z.string().uuid() });
export type PostPayload = z.infer<typeof postPayloadSchema>;

/** The analytics queue carries the id of a connected channel in `social_accounts`. */
export const accountPayloadSchema = z.object({ accountId: z.string().uuid() });

/** Comment-to-DM queues carry the id of a row in `leads` or `comment_automations`. */
export const leadPayloadSchema = z.object({ leadId: z.string().uuid() });
export const automationPayloadSchema = z.object({ automationId: z.string().uuid() });

/** Queues that are driven by a row in the `jobs` table. */
export const JOB_QUEUES = [
  QUEUE_NAMES.AI_TEXT,
  QUEUE_NAMES.AI_IMAGE,
  QUEUE_NAMES.AI_VIDEO,
  QUEUE_NAMES.RENDER_CAROUSEL,
  QUEUE_NAMES.RENDER_VIDEO,
  QUEUE_NAMES.SYSTEM_DUMMY,
  QUEUE_NAMES.MEDIA_NORMALIZE,
  QUEUE_NAMES.TRENDS_SCAN,
  QUEUE_NAMES.ALERTS_RUN,
] as const;

export type JobQueueName = (typeof JOB_QUEUES)[number];

export function isJobQueue(name: string): name is JobQueueName {
  return (JOB_QUEUES as readonly string[]).includes(name);
}

/** Job kinds the web app may create. The kind decides the queue. Unknown kinds are refused. */
export const JOB_KIND_TO_QUEUE: Record<string, JobQueueName> = {
  dummy: QUEUE_NAMES.SYSTEM_DUMMY,
  "ai.text": QUEUE_NAMES.AI_TEXT,
  "ai.image": QUEUE_NAMES.AI_IMAGE,
  "ai.video": QUEUE_NAMES.AI_VIDEO,
  "render.carousel": QUEUE_NAMES.RENDER_CAROUSEL,
  "render.video": QUEUE_NAMES.RENDER_VIDEO,
  "media.normalize": QUEUE_NAMES.MEDIA_NORMALIZE,
  "intelligence.generate": QUEUE_NAMES.AI_TEXT,
  "strategy.generate": QUEUE_NAMES.AI_TEXT,
  "strategy.regenerate_section": QUEUE_NAMES.AI_TEXT,
  "trends.scan": QUEUE_NAMES.TRENDS_SCAN,
  "alerts.run": QUEUE_NAMES.ALERTS_RUN,
  "studio.brief": QUEUE_NAMES.AI_TEXT,
  "studio.generate": QUEUE_NAMES.AI_IMAGE,
  /** Changing the words of a finished post. */
  "studio.revise": QUEUE_NAMES.AI_TEXT,
  "carousel.revise": QUEUE_NAMES.AI_TEXT,
  "carousel.outline": QUEUE_NAMES.AI_TEXT,
  "carousel.render": QUEUE_NAMES.RENDER_CAROUSEL,
  "video.storyboard": QUEUE_NAMES.AI_TEXT,
  "video.generate": QUEUE_NAMES.AI_VIDEO,
  "video.motion": QUEUE_NAMES.RENDER_VIDEO,
  "content.revise": QUEUE_NAMES.AI_TEXT,
  "blog.draft": QUEUE_NAMES.AI_TEXT,
  "analytics.insights": QUEUE_NAMES.AI_TEXT,
  "brand.website": QUEUE_NAMES.AI_TEXT,
  "create.ideas": QUEUE_NAMES.AI_TEXT,
  // Shares the queue for uploads: neither uses AI, and a queue of its own would cost database traffic all day.
  "blog.publish": QUEUE_NAMES.MEDIA_NORMALIZE,
  "comments.read": QUEUE_NAMES.MEDIA_NORMALIZE,
  "data.export": QUEUE_NAMES.MEDIA_NORMALIZE,
};

/** Kinds that spend credits: refused up front while a workspace has AI spending paused (the database refuses too). */
export const SPENDING_JOB_KINDS: ReadonlySet<string> = new Set([
  "ai.text", "ai.image", "ai.video", "intelligence.generate", "strategy.generate", "strategy.regenerate_section",
  "trends.scan", "alerts.run", "studio.brief", "studio.generate", "studio.revise", "carousel.revise", "carousel.outline", "video.storyboard",
  "video.generate", "content.revise", "blog.draft", "analytics.insights", "brand.website", "create.ideas",
]);

/** Retry policy: provider errors retry with back-off; validation and credit failures never retry. */
export const QUEUE_RETRY = { retryLimit: 3, retryDelay: 15, retryBackoff: true } as const;
export const NO_RETRY = { retryLimit: 0 } as const;

/** Per-kind rough durations (seconds) for the progress UI. Always shown as estimates. */
export const JOB_ETA_SECONDS: Record<string, number> = {
  dummy: 10,
  "ai.text": 15,
  "ai.image": 25,
  "ai.video": 180,
  "render.carousel": 30,
  "render.video": 120,
  "media.normalize": 5,
  /** A workspace export: reading every table and zipping it. */
  "data.export": 30,
  "intelligence.generate": 180,
  "strategy.generate": 120,
  "strategy.regenerate_section": 25,
  "trends.scan": 60,
  "alerts.run": 30,
  "studio.brief": 20,
  "studio.generate": 45,
  "studio.revise": 15,
  "carousel.revise": 20,
  "carousel.outline": 20,
  /** PNG and PDF: about 5 s a slide. With MP4: about 25 s a slide. */
  "carousel.render": 60,
  "video.storyboard": 25,
  /** Each AI clip takes 1.5 to 4 minutes; shots are made one after another. */
  "video.generate": 480,
  "video.motion": 120,
  "content.revise": 15,
  "blog.draft": 40,
  "analytics.insights": 20,
  "brand.website": 15,
  "create.ideas": 15,
  "blog.publish": 20,
  "comments.read": 20,
};

/**
 * Rough credit cost shown BEFORE an action runs (the real cost is settled afterwards and is usually lower).
 * Kept here so the screens and the server agree.
 */
export const ESTIMATED_CREDITS: Record<string, number> = {
  /** With the fast AI, at its exact cost: a report and a strategy each took about one US cent on 30 Dec 2026. */
  "intelligence.generate": 2,
  "strategy.generate": 2,
  "strategy.regenerate_section": 1,
  "trends.scan": 4,
  /** The brief (copy + image subject). Image generation is priced from the cost table per image, see estimateStudioGenerate. */
  "studio.brief": 1,
  /** New words for a finished post. A new picture is priced like any picture. */
  "studio.revise": 1,
  "carousel.revise": 1,
  /** Rendering itself is free (no AI); only the outline is metered. */
  "carousel.outline": 1,
  /** The storyboard. AI clips are priced from the cost table per second of video (see estimateVideo). */
  "video.storyboard": 1,
  /** An AI revision of one post from a reviewer's note. */
  "content.revise": 1,
  /** One article with its questions and search texts. */
  "blog.draft": 1,
  /** Advice on a brand's recent posts. */
  "analytics.insights": 1,
  /** Reading a website into the business profile. */
  "brand.website": 1,
};
