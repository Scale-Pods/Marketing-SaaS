import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { TrendsView } from "@/components/trends/TrendsView";
import type { TrendRun } from "@growth-os/db";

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

  // How many signals each scan produced, for the History rows. Only the run ids travel: a few thousand small rows at most.
  const signalCountByRun: Record<string, number> = {};
  if (runs.length > 0) {
    const { data: rows } = await supabase
      .from("trend_signals")
      .select("run_id")
      .eq("org_id", org.id)
      .in("run_id", runs.map((r) => r.id))
      .limit(5000);
    for (const r of (rows ?? []) as { run_id: string }[]) signalCountByRun[r.run_id] = (signalCountByRun[r.run_id] ?? 0) + 1;
  }

  // The chain is Business, Intelligence, Trends: each brand's newest finished report says what a scan searches for.
  const { data: reportRows } = await supabase
    .from("intelligence_reports")
    .select("id, brand_id, search_topics, created_at")
    .eq("org_id", org.id)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .limit(30);
  const reportByBrand: Record<string, { id: string; createdAt: string; topics: string[] }> = {};
  for (const r of (reportRows ?? []) as { id: string; brand_id: string; search_topics: string[] | null; created_at: string }[]) {
    if (!reportByBrand[r.brand_id]) reportByBrand[r.brand_id] = { id: r.id, createdAt: r.created_at, topics: r.search_topics ?? [] };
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
      <TrendsView brands={brands} defaultBrandId={brand?.id ?? brands[0]?.id ?? null} runs={runs} signalCountByRun={signalCountByRun} reportByBrand={reportByBrand} />
    </AppShell>
  );
}
