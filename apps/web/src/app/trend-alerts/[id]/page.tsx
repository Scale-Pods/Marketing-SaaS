import { notFound } from "next/navigation";
import { z } from "zod";
import type { TrendEvent, TrendRule, TrendWatch, TrendWatchRun } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { WatchDetail } from "@/components/trend-alerts/WatchDetail";
import type { Coverage, FilteredItem } from "@/components/trend-alerts/FeedTab";
import { suggestedKeywords } from "../suggestions";

export const dynamic = "force-dynamic";

export default async function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  // Every query is limited to this workspace as well as protected by row security.
  const { data: watch } = await supabase.from("trend_watches").select("*").eq("org_id", org.id).eq("id", id).maybeSingle();
  if (!watch) notFound();

  const since30d = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const [runsRes, eventsRes, coveredRes, filteredRes, statsRes, rulesRes, suggestedKeywordsByBrand] = await Promise.all([
    supabase.from("trend_watch_runs").select("*").eq("org_id", org.id).eq("watch_id", id).order("started_at", { ascending: false }).limit(100),
    supabase.from("trend_events").select("*").eq("org_id", org.id).eq("watch_id", id).order("first_seen_at", { ascending: false }).limit(100),
    supabase.from("trend_mentions").select("event_id, source, title, url").eq("org_id", org.id).eq("watch_id", id).not("event_id", "is", null).order("created_at", { ascending: false }).limit(500),
    supabase.from("trend_mentions").select("id, source, title, url").eq("org_id", org.id).eq("watch_id", id).is("event_id", null).order("created_at", { ascending: false }).limit(50),
    supabase.from("trend_stats_daily").select("day, mention_count").eq("org_id", org.id).eq("watch_id", id).gte("day", since30d).order("day", { ascending: true }),
    supabase.from("trend_rules").select("*").eq("org_id", org.id).or(`watch_id.eq.${id},watch_id.is.null`).order("created_at", { ascending: true }),
    suggestedKeywords(supabase, org.id),
  ]);

  const coverage: Record<string, Coverage[]> = {};
  for (const m of (coveredRes.data ?? []) as (Coverage & { event_id: string })[]) {
    (coverage[m.event_id] ??= []).push({ source: m.source, title: m.title, url: m.url });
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
      <PageHeader title="Trend" serifWord="alerts" />
      <WatchDetail
        watch={watch as TrendWatch}
        brands={brands}
        runs={(runsRes.data ?? []) as TrendWatchRun[]}
        events={(eventsRes.data ?? []) as TrendEvent[]}
        coverage={coverage}
        filtered={(filteredRes.data ?? []) as FilteredItem[]}
        stats={(statsRes.data ?? []) as { day: string; mention_count: number }[]}
        rules={(rulesRes.data ?? []) as TrendRule[]}
        suggestedKeywordsByBrand={suggestedKeywordsByBrand}
      />
    </AppShell>
  );
}
