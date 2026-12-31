import { notFound } from "next/navigation";
import { z } from "zod";
import { aiChoiceOf, canOpenScreen, nextStep, planGoal, planPostView, planProgress, planRunLabel, type AiOption } from "@growth-os/shared";
import type { Strategy } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { loadAiOptions } from "@/lib/api/ai-options";
import { beingMade, loadPlanRun, planRunOffer } from "@/lib/plan-run";
import { loadPlanWork } from "@/lib/plan-work";
import { loadPlanResults } from "@/lib/plan-results";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { PageHeader } from "@/components/ui/PageHeader";
import { StrategyDetail } from "@/components/strategy/StrategyDetail";

export const dynamic = "force-dynamic";

export default async function StrategyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, role, features } = ctx;

  const { data } = await supabase.from("strategies").select("*").eq("org_id", org.id).eq("id", id).maybeSingle();
  if (!data) notFound();
  const strategy = data as Strategy;
  const calendar = strategy.content_calendar ?? [];

  const [pillarsRes, mayApprove, work, sectionPrices, calendarPrices, run] = await Promise.all([
    supabase.from("brand_pillars").select("name, target_share_pct").eq("org_id", org.id).eq("brand_id", strategy.brand_id),
    supabase.rpc("can_approve_strategy", { p_strategy: id }),
    loadPlanWork(calendar.map((p) => p.id).join()),
    loadAiOptions(supabase, "section"),
    loadAiOptions(supabase, "calendar", [{ scope: strategy.scope }]),
    loadPlanRun(id),
  ]);

  // Where each planned post stands, from the post itself, with its first picture.
  const today = new Date().toISOString().slice(0, 10);
  const canOpen = (screen: string) => canOpenScreen(screen, role, features);
  const views = calendar.map((post) => ({ post, view: planPostView(post, work.get(post.id), today, canOpen) }));
  const itemIds = views.flatMap(({ view }) => view.itemId ?? []);
  const { data: media } = itemIds.length
    ? await supabase.from("content_item_media").select("content_item_id, kind, path, thumb_path").eq("org_id", org.id).in("content_item_id", itemIds).eq("position", 0)
    : { data: [] };
  const pictureOf = new Map((media ?? []).map((m) => [m.content_item_id, m.thumb_path ?? (m.kind === "image" ? m.path : null)]));
  const urls = await signMediaPaths(org.id, [...pictureOf.values()]);
  const posts = views.map(({ post, view }) => {
    const path = view.itemId ? pictureOf.get(view.itemId) : null;
    const row = view.itemId ? null : run?.posts.find((r) => r.plan_post_id === post.id);
    return { ...post, view, thumb: (path && urls[path]) || null, auto: row && run ? planRunLabel(row, run.status, today) : null };
  });

  const [journey, results] = await Promise.all([loadJourney(), planGoal(strategy.sections) ? loadPlanResults(itemIds) : null]);
  const made = beingMade(run);
  const progress = planProgress({ id, posts: calendar }, work, today, canOpen, made.ids);
  const mayApproveNow = mayApprove.data === true;
  const offer = strategy.status === "approved" || (strategy.status === "completed" && mayApproveNow) ? await planRunOffer({ brandId: strategy.brand_id, posts: calendar, stateOf: (p) => views.find((v) => v.post.id === p)!.view.state, run, today }) : null;
  const next = journey ? nextStep(journey, role, features) : null;
  const priceOf = (options: AiOption[]) => options.find((o) => o.id === aiChoiceOf(strategy.ai_model).id)?.about ?? null;
  const publishing = features.find((f) => f.feature === "publishing")?.level;

  return (
    <>
      <JourneyBar step="strategy" />
      <PageHeader title="Marketing" serifWord="strategy" />
      <StrategyDetail
        strategy={strategy}
        posts={posts}
        today={today}
        progress={progress}
        credits={{ section: priceOf(sectionPrices[0]!), calendar: priceOf(calendarPrices[0]!) }}
        guided={next !== null && next.href === progress.next?.href}
        canApprove={mayApproveNow}
        offer={offer}
        run={run && { id: run.id, status: run.status, stopReason: run.stop_reason, posts: run.posts.map((r) => ({ id: r.plan_post_id, state: r.state, makeOn: r.make_on, credits: r.credits })) }}
        results={results}
        brandName={ctx.brands.find((b) => b.id === strategy.brand_id)?.name ?? org.name}
        canSchedule={role === "owner" || role === "admin" || publishing === "edit" || publishing === "full"}
        pillars={((pillarsRes.data ?? []) as { name: string; target_share_pct: number }[]).map((p) => ({ name: p.name, target: p.target_share_pct }))}
      />
    </>
  );
}
