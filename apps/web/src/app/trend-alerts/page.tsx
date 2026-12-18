import { redirect } from "next/navigation";
import { z } from "zod";
import type { TrendWatch, TrendWatchRun } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { WatchList } from "@/components/trend-alerts/WatchList";
import { suggestedKeywords } from "./suggestions";

export const dynamic = "force-dynamic";

export default async function TrendAlertsPage({ searchParams }: { searchParams: Promise<{ watch?: string }> }) {
  // Older notification links point here with ?watch=: send them to that watch's own page.
  const { watch: linked } = await searchParams;
  if (linked && z.string().uuid().safeParse(linked).success) redirect(`/trend-alerts/${linked}`);

  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  let watchesQuery = supabase.from("trend_watches").select("*").eq("org_id", org.id);
  if (brand) watchesQuery = watchesQuery.eq("brand_id", brand.id);
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();

  const [watchesRes, runsRes, recentRes, suggestedKeywordsByBrand] = await Promise.all([
    watchesQuery.order("created_at", { ascending: false }),
    supabase.from("trend_watch_runs").select("watch_id, status").eq("org_id", org.id).order("started_at", { ascending: false }).limit(200),
    supabase.from("trend_events").select("watch_id").eq("org_id", org.id).gte("first_seen_at", dayAgo).limit(1000),
    suggestedKeywords(supabase, org.id),
  ]);

  const latestRuns: Record<string, Pick<TrendWatchRun, "status">> = {};
  for (const r of (runsRes.data ?? []) as Pick<TrendWatchRun, "watch_id" | "status">[]) latestRuns[r.watch_id] ??= { status: r.status };
  const recentCounts: Record<string, number> = {};
  for (const e of (recentRes.data ?? []) as { watch_id: string }[]) recentCounts[e.watch_id] = (recentCounts[e.watch_id] ?? 0) + 1;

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
        title="Trend"
        serifWord="alerts"
        subtitle="Watch any topic, brand or product across news, Reddit, the web and YouTube. AI keeps only what matters, groups duplicate coverage, spots unusual spikes, and alerts you the way you choose."
      />
      <WatchList
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        watches={(watchesRes.data ?? []) as TrendWatch[]}
        latestRuns={latestRuns}
        recentCounts={recentCounts}
        suggestedKeywordsByBrand={suggestedKeywordsByBrand}
      />
    </AppShell>
  );
}
