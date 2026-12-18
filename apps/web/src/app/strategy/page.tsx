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

export default async function StrategyPage({ searchParams }: { searchParams: Promise<{ signals?: string }> }) {
  const ctx = await getAppContext();
  const sp = await searchParams;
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

  // "Generate Strategy" on the Trends screen sends the picked trends here. They can come from any scan, so they are read
  // by id (row-level security keeps them inside this workspace) and added to the list the form offers.
  const pickedIds = (sp.signals ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s))
    .slice(0, 50);
  let initialBrandId: string | null = null;
  if (pickedIds.length > 0) {
    const { data: picked } = await supabase.from("trend_signals").select("*").in("id", pickedIds).eq("org_id", org.id);
    for (const sig of (picked ?? []) as TrendSignal[]) {
      initialBrandId ??= sig.brand_id;
      const list = (latestSignalsByBrand[sig.brand_id] ??= []);
      if (!list.some((s) => s.id === sig.id)) list.unshift(sig);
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
        initialSignalIds={pickedIds}
        initialBrandId={initialBrandId}
        competitorCandidates={competitorCandidates}
      />
    </AppShell>
  );
}
