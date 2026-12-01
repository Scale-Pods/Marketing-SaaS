import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { TrendsView } from "@/components/trends/TrendsView";
import type { TrendRun, TrendSignal } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function TrendsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const { data: runsData } = await supabase
    .from("trend_runs")
    .select("*")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const runs = (runsData ?? []) as TrendRun[];
  const latestRunByBrand: Record<string, TrendRun> = {};
  for (const run of runs) {
    if (!latestRunByBrand[run.brand_id]) {
      latestRunByBrand[run.brand_id] = run;
    }
  }

  const latestRunIds = Object.values(latestRunByBrand).map((r) => r.id);
  const signalsByRunId: Record<string, TrendSignal[]> = {};

  if (latestRunIds.length > 0) {
    const { data: signalsData } = await supabase
      .from("trend_signals")
      .select("*")
      .eq("org_id", org.id)
      .in("run_id", latestRunIds)
      .order("relevance_score", { ascending: false });

    const signals = (signalsData ?? []) as TrendSignal[];
    for (const sig of signals) {
      if (!signalsByRunId[sig.run_id]) {
        signalsByRunId[sig.run_id] = [];
      }
      signalsByRunId[sig.run_id]!.push(sig);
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
        title="Market"
        serifWord="trends"
        subtitle="Scan Reddit, Instagram, YouTube, Google Search, and Google Trends for signals tuned to your brand."
      />
      <TrendsView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        latestRunByBrand={latestRunByBrand}
        signalsByRunId={signalsByRunId}
      />
    </AppShell>
  );
}
