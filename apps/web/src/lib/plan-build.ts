import "server-only";
import { reportExtras, type AiChoiceId, type AiOption } from "@growth-os/shared";
import { pickedAi } from "@/lib/api/ai-options";
import { getAppContext } from "@/lib/app-context";
import { trendSources } from "@/lib/plan-repeat";

export interface PlanBuildOffer {
  report: boolean;
  trends: boolean;
  plan: boolean;
  sources: string[];
  /** What it usually comes to, and the most it may take, for everything together. */
  about: number;
  most: number;
  ai: AiOption;
  balance: number;
}

/**
 * What one press makes and costs. The parts that are there already are not made again: a report is made only when there is
 * none with topics to search for. The card shows it and the start works it out again.
 */
export async function planBuildOffer(a: { brandId: string; scope: "day" | "week" | "month"; ai: AiChoiceId; only?: "report" | "trends" }): Promise<PlanBuildOffer> {
  const { supabase, org } = await getAppContext();
  const by = { org_id: org.id, brand_id: a.brandId };
  const [reports, profile, balance, trends] = await Promise.all([
    supabase.from("intelligence_reports").select("id").match(by).eq("status", "completed").not("search_topics", "eq", "{}").limit(1),
    supabase.from("brand_profiles").select("social_urls").match(by).maybeSingle(),
    supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle(),
    trendSources(a.brandId),
  ]);
  const failed = reports.error ?? profile.error ?? balance.error;
  if (failed) throw new Error(failed.message);
  const want = { report: a.only === "report" || reports.data!.length === 0, trends: a.only !== "report", plan: !a.only };
  const [report, plan] = await Promise.all([
    pickedAi(supabase, "report", a.ai, reportExtras((profile.data?.social_urls ?? {}) as Record<string, string>)),
    pickedAi(supabase, "strategy", a.ai, { scope: a.scope }),
  ]);
  const sum = (of: "about" | "most") => (want.report ? report[of] : 0) + (want.trends ? trends.credits : 0) + (want.plan ? plan[of] : 0);
  return { ...want, sources: want.trends ? trends.sources : [], about: sum("about"), most: sum("most"), ai: plan, balance: balance.data?.balance ?? 0 };
}
