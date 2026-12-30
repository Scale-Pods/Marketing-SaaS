import "server-only";
import { cache } from "react";
import { approveBlocker, canOpenScreen, createLogger, planProgress, startedPostHref, type JourneyFacts, type PlanProgress, type StudioName } from "@growth-os/shared";
import type { CalendarItem } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";

/**
 * Where the active brand is on its journey. Read once per page, with the person's own session. Null when it could not be
 * read: the guide then says nothing instead of something wrong.
 */
export const loadJourney = cache(async (): Promise<JourneyFacts | null> => {
  const ctx = await getAppContext();
  if (!ctx.brand) return null;
  try {
    return await read(ctx, ctx.brand.id);
  } catch (e) {
    createLogger({ org_id: ctx.org.id, user_id: ctx.user.id }).warn("could not read the journey", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
});

interface ReviewAccess {
  level: number;
  maker_checker: boolean;
}

type Ctx = Awaited<ReturnType<typeof getAppContext>>;

function must<T extends { error: { message: string } | null }>(res: T): T {
  if (res.error) throw new Error(res.error.message);
  return res;
}

async function read({ supabase, org, user, role, features }: Ctx, brandId: string): Promise<JourneyFacts> {
  const head = { count: "exact", head: true } as const;
  const posts = () => supabase.from("content_items").select("id", head).eq("org_id", org.id).eq("brand_id", brandId);
  const newest = { ascending: false } as const;

  const [profile, reports, report, trends, run, approvedPlan, latestPlan, all, unapproved, ready, approved, waiting, sent, results, channels, access] = (
    await Promise.all([
      supabase.from("brand_profiles").select("brand_id", head).eq("org_id", org.id).eq("brand_id", brandId).or("description.not.is.null,website_url.not.is.null,products_services.not.is.null"),
      supabase.from("intelligence_reports").select("id", head).eq("org_id", org.id).eq("brand_id", brandId).eq("status", "completed"),
      supabase.from("intelligence_reports").select("status").eq("org_id", org.id).eq("brand_id", brandId).order("created_at", newest).limit(1),
      supabase.from("trend_signals").select("id", head).eq("org_id", org.id).eq("brand_id", brandId),
      supabase.from("trend_runs").select("status").eq("org_id", org.id).eq("brand_id", brandId).order("created_at", newest).limit(1),
      supabase.from("strategies").select("id, created_at, content_calendar").eq("org_id", org.id).eq("brand_id", brandId).eq("status", "approved").limit(1),
      supabase.from("strategies").select("id, status, created_at").eq("org_id", org.id).eq("brand_id", brandId).in("status", ["processing", "completed"]).order("created_at", newest).limit(1),
      posts().neq("status", "archived"),
      posts().eq("status", "ready"),
      posts().eq("status", "approved"),
      posts().in("status", ["approved", "scheduled", "published"]),
      supabase.from("content_items").select("id, status, created_by, edited_by, submitted_by").eq("org_id", org.id).eq("brand_id", brandId).in("status", ["ready", "in_review"]).limit(100),
      supabase.from("scheduled_posts").select("id", head).eq("org_id", org.id).eq("brand_id", brandId).in("status", ["scheduled", "published"]),
      supabase.from("post_analytics").select("id", head).eq("org_id", org.id).eq("brand_id", brandId),
      supabase.from("social_accounts").select("id", head).eq("org_id", org.id).eq("brand_id", brandId).eq("status", "active"),
      supabase.rpc("my_review_access", { p_org: org.id }),
    ])
  ).map(must);

  const rows = <T>(res: { data: unknown } | undefined) => (res?.data ?? []) as T[];
  const busy = (status: string | undefined, ...states: string[]) => Boolean(status && states.includes(status));
  const plan = rows<{ id: string; created_at: string; content_calendar: CalendarItem[] | null }>(approvedPlan)[0];
  const latest = rows<{ id: string; status: string; created_at: string }>(latestPlan)[0];

  const review = rows<ReviewAccess>(access)[0];

  // Where nobody has to approve, a finished post can go out as it is. Otherwise it waits for someone.
  const free = review !== undefined && !review.maker_checker;
  const inReview = rows<Waiting>(waiting).filter((i) => i.status === "in_review" || (!free && i.created_by === user.id));

  const [progress, decide] = await Promise.all([
    plan ? readProgress(supabase, org.id, brandId, plan.id, plan.content_calendar ?? [], (screen) => canOpenScreen(screen, role, features)) : null,
    sortWaiting(supabase, org.id, user.id, review, inReview),
  ]);

  return {
    hasBusinessProfile: Boolean(profile?.count),
    reports: reports?.count ?? 0,
    trends: trends?.count ?? 0,
    making: busy(rows<{ status: string }>(report)[0]?.status, "pending", "processing")
      ? "intelligence"
      : busy(rows<{ status: string }>(run)[0]?.status, "pending", "running")
        ? "trends"
        : latest?.status === "processing"
          ? "strategy"
          : null,
    planToApprove: latest?.status === "completed" && (!plan || latest.created_at > plan.created_at) ? latest.id : null,
    plan: progress,
    posts: all?.count ?? 0,
    toDecide: decide.length,
    toSend: inReview.filter((i) => i.status === "ready" && !decide.includes(i)).length,
    ready: (ready?.count ?? 0) + (free ? (unapproved?.count ?? 0) : 0),
    approved: approved?.count ?? 0,
    sent: sent?.count ?? 0,
    results: results?.count ?? 0,
    channels: channels?.count ?? 0,
  };
}

/** Which posts of the plan were begun, and which of those were kept. */
async function readProgress(supabase: Ctx["supabase"], orgId: string, brandId: string, planId: string, calendar: CalendarItem[], canOpen: (screen: string) => boolean): Promise<PlanProgress> {
  const from = (table: "studio_jobs" | "carousel_jobs") =>
    supabase.from(table).select("id, content_item_id, source_ref").eq("org_id", orgId).eq("source_ref->>strategy_id", planId).neq("status", "failed").order("created_at", { ascending: true }).limit(200);
  const [pictures, carousels, videos] = await Promise.all([
    from("studio_jobs"),
    from("carousel_jobs"),
    // A video keeps no link to the plan, only its title.
    supabase.from("video_jobs").select("id, content_item_id, topic").eq("org_id", orgId).eq("brand_id", brandId).neq("status", "failed").in("topic", calendar.map((p) => p.title)).order("created_at", { ascending: true }).limit(200),
  ]);

  const started = new Map<number, { saved: boolean; href: string }>();
  const add = (index: number | undefined, studio: StudioName, job: { id: string; content_item_id: string | null }) => {
    // One that was kept counts, whatever was tried after it.
    if (index === undefined || index < 0 || started.get(index)?.saved) return;
    started.set(index, { saved: job.content_item_id !== null, href: startedPostHref(studio, job.id) });
  };
  type FromPlan = { id: string; content_item_id: string | null; source_ref: { calendar_index?: number } };
  for (const j of (must(pictures).data ?? []) as FromPlan[]) add(j.source_ref.calendar_index, "picture", j);
  for (const j of (must(carousels).data ?? []) as FromPlan[]) add(j.source_ref.calendar_index, "carousel", j);
  for (const j of must(videos).data ?? []) add(calendar.findIndex((p) => p.title === j.topic), "video", j);

  return planProgress({ id: planId, posts: calendar }, started, new Date().toISOString().slice(0, 10), canOpen);
}

interface Waiting {
  id: string;
  status: string;
  created_by: string | null;
  edited_by: string | null;
  submitted_by: string | null;
}

/** The waiting posts this person may approve, by the same rules as Creative Review. */
async function sortWaiting(
  supabase: Ctx["supabase"],
  orgId: string,
  userId: string,
  access: ReviewAccess | undefined,
  waiting: Waiting[],
): Promise<Waiting[]> {
  if (waiting.length === 0 || !access) return [];
  const [self, steps] = await Promise.all([
    supabase.rpc("can_self_approve", { p_org: orgId }),
    supabase.rpc("review_steps", { p_org: orgId, p_items: waiting.map((i) => i.id) }),
  ]);
  const viewer = { userId, level: access.level, twoPerson: access.maker_checker && must(self).data !== true };
  const mayApprove = new Map((access.maker_checker ? (must(steps).data ?? []) : []).map((s) => [s.item_id, s.can_approve]));
  return waiting.filter((i) => approveBlocker({ status: i.status, createdBy: i.created_by, editedBy: i.edited_by, submittedBy: i.submitted_by, stepCanApprove: mayApprove.get(i.id) }, viewer) === null);
}
