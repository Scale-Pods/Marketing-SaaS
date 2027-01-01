import "server-only";
import { TREND_SOURCES, estimateTrendScanCredits, planEnd } from "@growth-os/shared";
import type { PlanRepeat, PlanRepeatRun } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";

export interface PlanRepeatState {
  repeat: PlanRepeat | null;
  /** The latest times it ran, newest first. */
  runs: PlanRepeatRun[];
  /** What this month's plans really cost. */
  spent: number;
  /** The scan before a plan. Null without a report, which has the topics to search for. */
  trends: { sources: string[]; credits: number } | null;
  /** The last day of the plan that runs now. */
  currentEnds: string | null;
  /** Only owners and admins let it spend by itself. */
  canChange: boolean;
}

/** The sources of the brand's last scan, else all of them, with the price of one scan. */
export async function trendSources(brandId: string): Promise<{ sources: string[]; credits: number }> {
  const { supabase, org } = await getAppContext();
  const { data, error } = await supabase.from("trend_runs").select("sources_requested").eq("org_id", org.id).eq("brand_id", brandId).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  const used = ((data[0]?.sources_requested ?? []) as string[]).filter((s) => (TREND_SOURCES as readonly string[]).includes(s));
  const sources = used.length ? used : [...TREND_SOURCES];
  return { sources, credits: estimateTrendScanCredits(sources, {}) };
}

/** The same, or null when there is no report, which has the topics to search for. */
export async function repeatTrends(brandId: string): Promise<PlanRepeatState["trends"]> {
  const { supabase, org } = await getAppContext();
  const [report, trends] = await Promise.all([
    supabase.from("intelligence_reports").select("id").eq("org_id", org.id).eq("brand_id", brandId).eq("status", "completed").not("search_topics", "eq", "{}").limit(1),
    trendSources(brandId),
  ]);
  if (report.error) throw new Error(report.error.message);
  return report.data.length ? trends : null;
}

export async function loadPlanRepeat(brandId: string): Promise<PlanRepeatState> {
  const { supabase, org, role } = await getAppContext();
  const [{ data: repeat, error }, trends, current] = await Promise.all([
    supabase.from("plan_repeats").select("*").eq("org_id", org.id).eq("brand_id", brandId).maybeSingle(),
    repeatTrends(brandId),
    supabase.from("strategies").select("starts_on, created_at, scope").eq("org_id", org.id).eq("brand_id", brandId).eq("status", "approved").maybeSingle(),
  ]);
  if (error || current.error) throw new Error((error ?? current.error)!.message);
  const [runs, spent] = repeat
    ? await Promise.all([
        supabase.from("plan_repeat_runs").select("*").eq("org_id", org.id).eq("repeat_id", repeat.id).order("created_at", { ascending: false }).limit(60),
        supabase.rpc("plan_repeat_spent", { p_repeat: repeat.id }),
      ])
    : [null, null];
  if (runs?.error || spent?.error) throw new Error((runs?.error ?? spent?.error)!.message);
  return {
    repeat,
    runs: runs?.data ?? [],
    spent: spent?.data ?? 0,
    trends,
    currentEnds: current.data ? planEnd(current.data.starts_on ?? current.data.created_at.slice(0, 10), current.data.scope) : null,
    canChange: role === "owner" || role === "admin",
  };
}
