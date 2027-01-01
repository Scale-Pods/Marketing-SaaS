import "server-only";
import { CREATE_PLATFORMS, createLogger, normalizePlatform, planPostView, studioFor, type CreateStart, type StudioPlatformId } from "@growth-os/shared";
import type { CalendarItem } from "@growth-os/db";
import { planDay } from "@/lib/plan-day";
import { beingMade, loadPlanRun } from "@/lib/plan-run";
import { loadPlanWork } from "@/lib/plan-work";
import { getAppContext } from "@/lib/app-context";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 86_400_000;

const platformOf = (raw: string | null | undefined): StudioPlatformId | null => CREATE_PLATFORMS.find((p) => p === normalizePlatform(raw)) ?? null;

const planned = (p: Pick<CalendarItem, "id" | "title" | "platform" | "scheduled_date">, brandId: string, strategyId: string, label: string): CreateStart => ({
  kind: "strategy",
  id: p.id,
  label: p.scheduled_date ? `${label}, ${planDay(p.scheduled_date)}` : label,
  title: p.title,
  ask: p.title,
  platform: platformOf(p.platform),
  brandId,
  strategyId,
});

const trend = (s: { id: string; topic: string; brand_id: string }, label: string): CreateStart => ({ kind: "trend", id: s.id, label, title: s.topic, ask: s.topic, platform: null, brandId: s.brand_id });

/** What the screen was opened for: a planned post or a trend named in the address. Null when it is not there (any more). */
export async function loadWantedStart(wanted: { planned?: string; signal?: string }): Promise<CreateStart | null> {
  const { supabase, org } = await getAppContext();
  if (wanted.planned && UUID.test(wanted.planned)) {
    const { data } = await supabase.from("plan_posts").select("id, title, platform, scheduled_date, brand_id, strategy_id").eq("id", wanted.planned).eq("org_id", org.id).maybeSingle();
    return data ? planned(data, data.brand_id, data.strategy_id, "From your plan") : null;
  }
  if (wanted.signal && UUID.test(wanted.signal)) {
    const { data } = await supabase.from("trend_signals").select("id, topic, brand_id").eq("id", wanted.signal).eq("org_id", org.id).maybeSingle();
    return data ? trend(data, "From your trends") : null;
  }
  return null;
}

/** Up to three things to start from: the next planned post, this week's strongest trend, and the post that did best lately. */
export async function loadCreateStarts(brandId: string, canOpen: (screen: string) => boolean): Promise<CreateStart[]> {
  const { supabase, org } = await getAppContext();
  const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  const today = new Date().toISOString().slice(0, 10);

  async function nextPlanned(): Promise<CreateStart | null> {
    if (!canOpen("strategy")) return null;
    const { data: plan } = await supabase.from("strategies").select("id, content_calendar").eq("org_id", org.id).eq("brand_id", brandId).eq("status", "approved").limit(1).maybeSingle();
    const posts = ((plan?.content_calendar ?? []) as CalendarItem[]).filter((p) => studioFor(p.content_type) !== "video");
    if (!plan || posts.length === 0) return null;
    const [work, run] = await Promise.all([loadPlanWork(posts.map((p) => p.id).join()), loadPlanRun(plan.id)]);
    const busy = beingMade(run).ids;
    const open = posts.filter((p) => !busy?.has(p.id) && planPostView(p, work.get(p.id), today).state === "to_make");
    const next = open.sort((a, b) => (a.scheduled_date ?? "9").localeCompare(b.scheduled_date ?? "9"))[0];
    return next ? planned(next, brandId, plan.id, "Next in your plan") : null;
  }

  async function strongestTrend(): Promise<CreateStart | null> {
    if (!canOpen("trends")) return null;
    const { data } = await supabase.from("trend_signals").select("id, topic, brand_id").eq("org_id", org.id).eq("brand_id", brandId).gte("created_at", ago(7)).order("relevance_score", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    return data ? trend(data, "A trend from this week") : null;
  }

  async function bestPost(): Promise<CreateStart | null> {
    if (!canOpen("analytics")) return null;
    const { data: best } = await supabase.from("post_analytics").select("scheduled_post_id, platform").eq("org_id", org.id).eq("brand_id", brandId).gte("published_at", ago(90)).gt("engagement", 0).order("engagement", { ascending: false }).limit(1).maybeSingle();
    if (!best) return null;
    const { data: post } = await supabase.from("scheduled_posts").select("id, caption").eq("id", best.scheduled_post_id).eq("org_id", org.id).maybeSingle();
    const title = post?.caption?.split("\n").find((l) => l.trim())?.trim().slice(0, 140);
    return post && title ? { kind: "post", id: post.id, label: "A post that did well", title, ask: `Another post like this one: ${title}`, platform: platformOf(best.platform), brandId } : null;
  }

  // A start that cannot be read is left out: the box works without it.
  const log = createLogger({ org_id: org.id });
  const found = await Promise.all(
    [nextPlanned(), strongestTrend(), bestPost()].map((p) =>
      p.catch((e: unknown) => {
        log.warn("could not read something to start from", { error: e instanceof Error ? e.message : String(e) });
        return null;
      }),
    ),
  );
  return found.filter((s): s is CreateStart => s !== null);
}
