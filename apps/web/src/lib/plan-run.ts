import "server-only";
import { cache } from "react";
import { PLAN_RUN_AHEAD_DAYS, getStudioStyle, mayUse, planRunPicks, planRunPostCredits, STUDIO_STYLES, type PlanPostState, type PlanRunPick, type PlanRunPost } from "@growth-os/shared";
import { DEFAULT_IMAGE_MODEL, imageModels } from "@growth-os/ai";
import type { PlanRun, PlanRunPostRow } from "@growth-os/db";
import { assertImageModel, estimateStudioImages } from "@/lib/api/studio-jobs";
import { getAppContext } from "@/lib/app-context";

export interface LoadedPlanRun extends PlanRun {
  posts: PlanRunPostRow[];
}

/** The posts of this plan that make themselves, once someone started that. Read once per page, with the person's own session. */
export const loadPlanRun = cache(async (strategyId: string): Promise<LoadedPlanRun | null> => {
  const { supabase, org } = await getAppContext();
  const { data: run, error } = await supabase.from("plan_runs").select("*").eq("org_id", org.id).eq("strategy_id", strategyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!run) return null;
  const { data: posts, error: e2 } = await supabase.from("plan_run_posts").select("*").eq("org_id", org.id).eq("run_id", run.id).order("make_on").limit(200);
  if (e2) throw new Error(e2.message);
  return { ...run, posts };
});

/** The posts the app is making by itself, and whether it is busy with one at this moment. */
export function beingMade(run: LoadedPlanRun | null): { ids: Set<string>; now: boolean } {
  const open = run?.status === "running" ? run.posts.filter((p) => p.state === "waiting" || p.state === "making") : [];
  const today = new Date().toISOString().slice(0, 10);
  return { ids: new Set(open.map((p) => p.plan_post_id)), now: open.some((p) => p.state === "making" || p.make_on <= today) };
}

export interface PlanRunOffer {
  picks: PlanRunPick[];
  skipped: { id: string; title: string; reason: string }[];
  /** The picture models that can make every picture of this plan, with what each post costs with it. */
  models: { id: string; label: string; credits: number[] }[];
  defaultModel: string;
  /** The look used last for this brand, so a plan matches what is already there. */
  look: string;
  balance: number;
  aheadDays: number;
}

/**
 * What one click makes and what it costs. The page shows it and the start works it out again, so what is agreed to is what
 * happens. `retry`: only these posts, which failed before. Null when this person may not start it.
 */
export async function planRunOffer(a: {
  brandId: string;
  posts: readonly PlanRunPost[];
  stateOf: (id: string) => PlanPostState;
  run: LoadedPlanRun | null;
  today: string;
  retry?: ReadonlySet<string>;
}): Promise<PlanRunOffer | null> {
  const { supabase, org, role, features } = await getAppContext();
  if (!mayUse("studio", "full", role, features)) return null;
  const taken = new Set((a.run?.posts ?? []).filter((p) => p.state !== "done").map((p) => p.plan_post_id));
  // A video starts as slides, so it needs both.
  const may = (screen: string) => (screen === "studio" ? true : mayUse("carousel_studio", "full", role, features) && (screen === "carousel_studio" || mayUse("video_studio", "edit", role, features)));
  const { picks, skipped } = planRunPicks(a.posts, { today: a.today, stateOf: a.stateOf, mayUse: may, taken, retry: a.retry });

  const ratios = [...new Set(picks.filter((p) => p.kind === "picture").map((p) => p.aspectRatio))];
  const [balance, last, ...priced] = await Promise.all([
    supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle(),
    supabase.from("studio_jobs").select("style_id").eq("org_id", org.id).eq("brand_id", a.brandId).order("created_at", { ascending: false }).limit(1),
    ...imageModels().map(async (m) => {
      try {
        const each = new Map<string, number>();
        for (const aspectRatio of ratios) {
          assertImageModel(m.id, aspectRatio);
          each.set(aspectRatio, (await estimateStudioImages({ model: m.id, aspectRatio, count: 1 })).credits);
        }
        return { id: m.id, label: m.label, credits: picks.map((p) => planRunPostCredits(p, (r) => each.get(r) ?? 0)) };
      } catch {
        return null; // it cannot make one of these shapes, or has no price: not offered
      }
    }),
  ]);
  const used = last.data?.[0]?.style_id;
  const models = priced.filter((m) => m !== null);
  return {
    picks,
    skipped,
    models,
    defaultModel: models.some((m) => m.id === DEFAULT_IMAGE_MODEL) ? DEFAULT_IMAGE_MODEL : (models[0]?.id ?? DEFAULT_IMAGE_MODEL),
    look: used && getStudioStyle(used) ? used : STUDIO_STYLES[0]!.id,
    balance: balance.data?.balance ?? 0,
    aheadDays: PLAN_RUN_AHEAD_DAYS,
  };
}
