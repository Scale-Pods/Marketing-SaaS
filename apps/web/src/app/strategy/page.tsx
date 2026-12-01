import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { StrategyView } from "@/components/strategy/StrategyView";
import type {
  CompetitorCandidate,
  Strategy,
  TrendRun,
  TrendSignal,
} from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function StrategyPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const [strategiesRes, runsRes, candidatesRes] = await Promise.all([
    supabase
      .from("strategies")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("trend_runs")
      .select("id, brand_id, created_at")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("competitor_candidates")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const strategies = (strategiesRes.data ?? []) as Strategy[];
  const runs = (runsRes.data ?? []) as Pick<
    TrendRun,
    "id" | "brand_id" | "created_at"
  >[];
  const competitorCandidates = (candidatesRes.data ??
    []) as CompetitorCandidate[];

  // Find the latest trend run per brand, then load its signals
  const latestRunIdByBrand = new Map<string, string>();
  for (const r of runs) {
    if (!latestRunIdByBrand.has(r.brand_id)) {
      latestRunIdByBrand.set(r.brand_id, r.id);
    }
  }

  const latestRunIds = Array.from(latestRunIdByBrand.values());
  const latestSignalsByBrand: Record<string, TrendSignal[]> = {};

  if (latestRunIds.length > 0) {
    const { data: signalsData } = await supabase
      .from("trend_signals")
      .select("*")
      .eq("org_id", org.id)
      .in("run_id", latestRunIds)
      .order("relevance_score", { ascending: false });

    const signals = (signalsData ?? []) as TrendSignal[];
    for (const sig of signals) {
      if (!latestSignalsByBrand[sig.brand_id]) {
        latestSignalsByBrand[sig.brand_id] = [];
      }
      latestSignalsByBrand[sig.brand_id]!.push(sig);
    }
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Marketing"
        serifWord="strategy"
        subtitle="Generate 7-part brand strategies, regenerate individual sections, approve plans, and review competitor suggestions."
      />
      <StrategyView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        strategies={strategies}
        latestSignalsByBrand={latestSignalsByBrand}
        competitorCandidates={competitorCandidates}
      />
    </AppShell>
  );
}
