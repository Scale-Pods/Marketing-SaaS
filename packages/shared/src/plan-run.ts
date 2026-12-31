/**
 * Making a plan's posts with one click: which posts are made, on which day, and what it costs. Used for the price that is
 * shown AND for the start, so the two always agree. What happens to each post after that is decided in the database
 * (plan_run_next). Pure rules, no database.
 */
import { normalizePlatform } from "./content-batch";
import { ESTIMATED_CREDITS } from "./queues";
import type { PlanPostState, PlannedPost, StudioName } from "./plan";
import { planFormat } from "./strategy";
import { PLATFORM_DEFAULT_RATIO, type StudioPlatformId, type StudioRatio } from "./studio";

/** Posts are made this many days before they go out, so a post that is changed or dropped later has cost nothing. */
export const PLAN_RUN_AHEAD_DAYS = 7;
/** Most posts one click may take on. A month plan has at most 30. */
export const PLAN_RUN_MAX_POSTS = 60;

export interface PlanRunPost extends PlannedPost {
  platform?: string | null;
}

/** One post that will be made. */
export interface PlanRunPick {
  id: string;
  title: string;
  kind: StudioName;
  platform: StudioPlatformId;
  aspectRatio: StudioRatio;
  /** The day it is made, YYYY-MM-DD. */
  makeOn: string;
}

const KIND: Record<ReturnType<typeof planFormat>, StudioName> = { post: "picture", carousel: "carousel", video: "video" };
const SCREEN: Record<StudioName, { screen: string; name: string }> = {
  picture: { screen: "studio", name: "AI Studio" },
  carousel: { screen: "carousel_studio", name: "Carousel Studio" },
  video: { screen: "video_studio", name: "Video Studio" },
};

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The day a post is made: a week before it goes out, or today when that is sooner or it has no day. */
export function planRunDay(date: string | null | undefined, today: string): string {
  const early = date ? addDays(date, -PLAN_RUN_AHEAD_DAYS) : today;
  return early > today ? early : today;
}

/**
 * The posts one click makes: every planned post nobody has started, whose day has not passed. `retry` names posts that
 * were tried before and failed: exactly those are taken. What cannot be made is listed with the reason.
 */
export function planRunPicks(
  posts: readonly PlanRunPost[],
  opts: { today: string; stateOf: (id: string) => PlanPostState; mayUse?: (screen: string) => boolean; taken?: ReadonlySet<string>; retry?: ReadonlySet<string> },
): { picks: PlanRunPick[]; skipped: { id: string; title: string; reason: string }[] } {
  const picks: PlanRunPick[] = [];
  const skipped: { id: string; title: string; reason: string }[] = [];
  for (const p of posts) {
    if (opts.retry ? !opts.retry.has(p.id) : opts.stateOf(p.id) !== "to_make" || opts.taken?.has(p.id)) continue;
    const skip = (reason: string) => skipped.push({ id: p.id, title: p.title, reason });
    const platform = normalizePlatform(p.platform);
    const kind = KIND[planFormat(p.content_type, p.platform)];
    if (p.scheduled_date && p.scheduled_date < opts.today) skip("Its day has passed.");
    else if (!platform) skip("Its platform is not one we can post to.");
    else if (opts.mayUse && !opts.mayUse(SCREEN[kind].screen)) skip(`You do not have access to ${SCREEN[kind].name}.`);
    else if (picks.length >= PLAN_RUN_MAX_POSTS) skip(`One click makes at most ${PLAN_RUN_MAX_POSTS} posts.`);
    else picks.push({ id: p.id, title: p.title, kind, platform, aspectRatio: kind === "picture" ? PLATFORM_DEFAULT_RATIO[platform] : "4:5", makeOn: planRunDay(p.scheduled_date, opts.today) });
  }
  // In the order they are made: that is also the order the credits run out in.
  picks.sort((a, b) => a.makeOn.localeCompare(b.makeOn));
  return { picks, skipped };
}

/** What one post costs. A carousel and a video made from slides have no AI picture: only their words cost anything. */
export function planRunPostCredits(pick: PlanRunPick, pictureCredits: (ratio: StudioRatio) => number): number {
  if (pick.kind === "picture") return (ESTIMATED_CREDITS["studio.brief"] ?? 1) + pictureCredits(pick.aspectRatio);
  return ESTIMATED_CREDITS["carousel.outline"] ?? 1;
}

/** How many of these posts, in order, the balance pays for. */
export function planRunCovered(credits: readonly number[], balance: number): number {
  let left = balance;
  const stop = credits.findIndex((c) => (left -= c) < 0);
  return stop === -1 ? credits.length : stop;
}

const NOUN: Record<StudioName, [string, string]> = { picture: ["picture post", "picture posts"], carousel: ["carousel", "carousels"], video: ["short video", "short videos"] };

/** "5 picture posts, 4 carousels and 2 short videos". */
export function planRunWords(picks: readonly Pick<PlanRunPick, "kind">[]): string {
  const parts = (["picture", "carousel", "video"] as const).flatMap((k) => {
    const n = picks.filter((p) => p.kind === k).length;
    return n ? [`${n} ${NOUN[k][n === 1 ? 0 : 1]}`] : [];
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

export type PlanRunStatus = "running" | "stopped" | "done";
export type PlanRunPostState = "waiting" | "making" | "done" | "failed";

/** How a planned post stands in the run, in words for its card. `day`: when a later one is made. Null when its own state says it better. */
export function planRunLabel(p: { state: PlanRunPostState; make_on: string; error_message?: string | null }, run: PlanRunStatus, today: string): { label: string; note: string | null; day: string | null; busy: boolean } | null {
  if (p.state === "making") return { label: run === "running" ? "Being made" : "Stopped", note: null, day: null, busy: run === "running" };
  if (p.state === "failed") return { label: "Could not be made", note: p.error_message ?? null, day: null, busy: false };
  if (p.state === "waiting" && run === "running") return { label: p.make_on > today ? "Planned" : "In line", note: null, day: p.make_on > today ? p.make_on : null, busy: true };
  return null;
}
