import type { CompetitorCandidate, Strategy, TrendSignal } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { loadAiOptions } from "@/lib/api/ai-options";
import { loadPlanRepeat } from "@/lib/plan-repeat";
import { PageHeader } from "@/components/ui/PageHeader";
import { RepeatPlans } from "@/components/strategy/RepeatPlans";
import { StrategyList } from "@/components/strategy/StrategyList";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StrategyPage({ searchParams }: { searchParams: Promise<{ signals?: string }> }) {
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const sp = await searchParams;
  const { supabase, org, brand, brands } = ctx;

  let strategiesQuery = supabase.from("strategies").select("*").eq("org_id", org.id);
  let candidatesQuery = supabase.from("competitor_candidates").select("*").eq("org_id", org.id);
  if (brand) {
    strategiesQuery = strategiesQuery.eq("brand_id", brand.id);
    candidatesQuery = candidatesQuery.eq("brand_id", brand.id);
  }

  const [strategiesRes, signalsRes, candidatesRes, aiOptions, repeat] = await Promise.all([
    strategiesQuery.order("created_at", { ascending: false }).limit(50),
    supabase.from("trend_signals").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).order("relevance_score", { ascending: false }).limit(200),
    candidatesQuery.order("created_at", { ascending: false }).limit(50),
    loadAiOptions(supabase, "strategy", [{ scope: "day" }, { scope: "week" }, { scope: "month" }]),
    brand ? loadPlanRepeat(brand.id) : null,
  ]);
  const optionsFor = { day: aiOptions[0]!, week: aiOptions[1]!, month: aiOptions[2]! };

  const signalsByBrand: Record<string, TrendSignal[]> = {};
  for (const s of (signalsRes.data ?? []) as TrendSignal[]) (signalsByBrand[s.brand_id] ??= []).push(s);

  // "Generate Strategy" on the Trends screen sends the picked trends here. They can be older than the list above, so they
  // are read by id (this workspace only) and added to it.
  const pickedIds = (sp.signals ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => UUID.test(s))
    .slice(0, 50);
  let initialBrandId: string | null = null;
  if (pickedIds.length > 0) {
    const { data: picked } = await supabase.from("trend_signals").select("*").in("id", pickedIds).eq("org_id", org.id);
    for (const sig of (picked ?? []) as TrendSignal[]) {
      initialBrandId ??= sig.brand_id;
      const list = (signalsByBrand[sig.brand_id] ??= []);
      if (!list.some((s) => s.id === sig.id)) list.unshift(sig);
    }
  }

  return (
    <>
      <JourneyBar step="strategy" />
      <PageHeader title="Marketing" serifWord="strategy" subtitle="Every strategy generated for your brand. Pick a scope and trends, generate, and approve the one that should drive your content." />
      <StrategyList
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        strategies={(strategiesRes.data ?? []) as Strategy[]}
        signalsByBrand={signalsByBrand}
        aiOptions={optionsFor}
        repeat={brand && repeat && <RepeatPlans key={brand.id} brandId={brand.id} state={repeat} aiOptions={optionsFor} today={new Date().toISOString().slice(0, 10)} />}
        madeByItself={(repeat?.runs ?? []).flatMap((r) => r.strategy_id ?? [])}
        initialSignalIds={pickedIds}
        initialBrandId={initialBrandId}
        competitorCandidates={(candidatesRes.data ?? []) as CompetitorCandidate[]}
      />
    </>
  );
}
