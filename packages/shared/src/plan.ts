/**
 * A plan and the posts made for it. Where a planned post stands is worked out here from the real post, and never stored,
 * so the plan, the Dashboard and the guide always agree. Pure rules, no database.
 */
import { isVideoPost, normalizePlatform } from "./content-batch";
import { PLATFORM_LIMITS } from "./publishing";

export type StudioName = "picture" | "carousel" | "video";
const STUDIO_HREF: Record<StudioName, string> = { picture: "/studio", carousel: "/carousel-studio", video: "/video-studio" };
const STUDIO_SCREEN: Record<StudioName, string> = { picture: "studio", carousel: "carousel_studio", video: "video_studio" };

/** Which studio makes a planned post, from the type written in the plan. */
export function studioFor(contentType: string | null | undefined): StudioName {
  if (/carousel/i.test(contentType ?? "")) return "carousel";
  return isVideoPost(contentType) ? "video" : "picture";
}

/** Opens a planned post, filled in, in the studio that makes it. Someone without that studio gets the picture one. */
export function plannedPostHref(postId: string, contentType: string | null | undefined, canOpen: (screen: string) => boolean = () => true): string {
  const studio = studioFor(contentType);
  return `${STUDIO_HREF[canOpen(STUDIO_SCREEN[studio]) ? studio : "picture"]}?planned=${postId}`;
}

/** Opens a post that was started earlier. */
export const startedPostHref = (studio: StudioName, jobId: string): string => `${STUDIO_HREF[studio]}?job=${jobId}`;

export interface PlannedPost {
  id: string;
  title: string;
  content_type?: string | null;
  /** YYYY-MM-DD, or none for any day. */
  scheduled_date?: string | null;
  platform?: string | null;
}

/** What exists for one planned post: the saved posts, and the studio work that has not become one yet. */
export interface PlanWork {
  posts: { id: string; status: string; created_at: string }[];
  started: { studio: StudioName; id: string; created_at: string }[];
}

export type PlanPostState = "to_make" | "missed" | "started" | "ready" | "sent_back" | "in_review" | "approved" | "scheduled" | "published";

export const PLAN_POST_LABEL: Record<PlanPostState, string> = {
  to_make: "To make",
  missed: "Not made",
  started: "Started",
  ready: "Made",
  sent_back: "Sent back",
  in_review: "In review",
  approved: "Approved",
  scheduled: "Scheduled",
  published: "Published",
};

/** A saved post's status as a state on the plan, and how far along it is: the furthest one speaks for the planned post. */
const POST_STATE: Record<string, { state: PlanPostState; far: number }> = {
  rejected: { state: "sent_back", far: 1 },
  draft: { state: "ready", far: 2 },
  ready: { state: "ready", far: 2 },
  in_review: { state: "in_review", far: 3 },
  approved: { state: "approved", far: 4 },
  scheduled: { state: "scheduled", far: 5 },
  published: { state: "published", far: 6 },
};

export interface PlanPostView {
  state: PlanPostState;
  /** The saved post, once there is one. */
  itemId: string | null;
  /** The post itself, the work on it, or the studio that makes it. */
  href: string;
}

const newest = <T extends { created_at: string }>(rows: readonly T[]): T | undefined => [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

/** Where one planned post stands. `today` is YYYY-MM-DD. */
export function planPostView(post: PlannedPost, work: PlanWork | undefined, today: string, canOpen?: (screen: string) => boolean): PlanPostView {
  const far = (status: string) => POST_STATE[status]?.far ?? 0;
  // An archived or unknown post says nothing about the plan.
  const posts = (work?.posts ?? []).filter((p) => far(p.status) > 0);
  const best = Math.max(0, ...posts.map((p) => far(p.status)));
  const item = newest(posts.filter((p) => far(p.status) === best));
  if (item) return { state: POST_STATE[item.status]!.state, itemId: item.id, href: `/review?item=${item.id}` };
  const begun = newest(work?.started ?? []);
  if (begun) return { state: "started", itemId: null, href: startedPostHref(begun.studio, begun.id) };
  return { state: post.scheduled_date && post.scheduled_date < today ? "missed" : "to_make", itemId: null, href: plannedPostHref(post.id, post.content_type, canOpen) };
}

export interface PlanProgress {
  id: string;
  planned: number;
  made: number;
  /** Still for someone to make: not made, not being made by the app, and the day has not passed. */
  left: number;
  /** The day has passed and there is no finished post. */
  missed: number;
  /** The channel of each post in `left`, as the plan writes it. */
  leftFor: (string | null)[];
  /** The next of those, and where it opens. */
  next: { title: string; href: string } | null;
  /** Every day in the plan has passed. */
  over: boolean;
}

/** How far a plan is. `work` is keyed by planned post. `beingMade`: posts the app is making by itself, so nobody is asked to. */
export function planProgress(plan: { id: string; posts: readonly PlannedPost[] }, work: ReadonlyMap<string, PlanWork>, today: string, canOpen?: (screen: string) => boolean, beingMade?: ReadonlySet<string>): PlanProgress {
  const passed = (p: PlannedPost) => Boolean(p.scheduled_date && p.scheduled_date < today);
  const seen = plan.posts.map((post) => ({ post, view: planPostView(post, work.get(post.id), today, canOpen) }));
  const open = seen.filter(({ post, view }) => view.itemId === null && !passed(post) && !beingMade?.has(post.id));
  // The earliest day first; posts for any day come last. Otherwise the order of the plan.
  const next = [...open].sort((a, b) => (a.post.scheduled_date ?? "9").localeCompare(b.post.scheduled_date ?? "9"))[0];
  return {
    id: plan.id,
    planned: plan.posts.length,
    made: seen.filter(({ view }) => view.itemId !== null).length,
    left: open.length,
    missed: seen.filter(({ post, view }) => view.itemId === null && passed(post) && !beingMade?.has(post.id)).length,
    leftFor: open.map(({ post }) => post.platform ?? null),
    next: next ? { title: next.post.title, href: next.view.href } : null,
    over: plan.posts.length > 0 && plan.posts.every(passed),
  };
}

/**
 * Of these posts, how many are meant for a channel that is not connected, most first. A post for no channel, or for
 * one the app cannot connect, is left out: connecting something would not help it.
 */
export function withoutChannel(platforms: readonly (string | null)[], connected: readonly string[]): { channel: string; posts: number }[] {
  const have = new Set(connected.map(normalizePlatform));
  const missing = new Map<string, number>();
  for (const raw of platforms) {
    const platform = normalizePlatform(raw);
    if (platform && !have.has(platform)) missing.set(PLATFORM_LIMITS[platform].label, (missing.get(PLATFORM_LIMITS[platform].label) ?? 0) + 1);
  }
  return [...missing].map(([channel, posts]) => ({ channel, posts })).sort((a, b) => b.posts - a.posts || a.channel.localeCompare(b.channel));
}
