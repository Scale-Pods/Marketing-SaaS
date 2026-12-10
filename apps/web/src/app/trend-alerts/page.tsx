import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { TrendAlertsView } from "@/components/trend-alerts/TrendAlertsView";
import type {
  TrendEvent,
  TrendRule,
  TrendWatch,
  TrendWatchRun,
} from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function TrendAlertsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  let watchesQuery = supabase
    .from("trend_watches")
    .select("*")
    .eq("org_id", org.id);

  if (brand) {
    watchesQuery = watchesQuery.eq("brand_id", brand.id);
  }

  let eventsQuery = supabase
    .from("trend_events")
    .select("*")
    .eq("org_id", org.id);

  if (brand) {
    eventsQuery = eventsQuery.eq("brand_id", brand.id);
  }

  const [watchesRes, rulesRes, eventsRes, runsRes] = await Promise.all([
    watchesQuery.order("created_at", { ascending: false }),
    supabase
      .from("trend_rules")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false }),
    eventsQuery.order("last_seen_at", { ascending: false }).limit(100),
    supabase
      .from("trend_watch_runs")
      .select("*")
      .eq("org_id", org.id)
      .order("started_at", { ascending: false })
      .limit(50),
  ]);

  const watches = (watchesRes.data ?? []) as TrendWatch[];
  const rules = (rulesRes.data ?? []) as TrendRule[];
  const events = (eventsRes.data ?? []) as TrendEvent[];
  const runs = (runsRes.data ?? []) as TrendWatchRun[];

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
        subtitle="Track keywords across news, RSS feeds, Reddit, the web and YouTube with monthly credit caps and instant alerts."
      />
      <TrendAlertsView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        watches={watches}
        rules={rules}
        events={events}
        runs={runs}
      />
    </AppShell>
  );
}
