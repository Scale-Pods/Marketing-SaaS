import { getAppContext } from "@/lib/app-context";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { DashboardMetrics } from "@/components/dashboard/DashboardMetrics";
import { ThisWeekStrip } from "@/components/dashboard/ThisWeekStrip";
import { RecentActivity } from "@/components/dashboard/RecentActivity";
import { ConnectedPlatforms } from "@/components/dashboard/ConnectedPlatforms";
import { PipelineCards } from "@/components/dashboard/PipelineCards";
import { emptyWeek, type DashboardData } from "@/lib/dashboard-data";
import { sampleDashboard } from "@/lib/dashboard-sample";
import Link from "next/link";
import { setupSteps, type SetupFacts } from "@growth-os/shared";
import { GettingStarted } from "@/components/dashboard/GettingStarted";
import { Sparkles, Target, Plus } from "lucide-react";
import { loadOpenWork } from "@/lib/server-only/planning";
import { TeamStrip } from "@/components/planning/TeamStrip";

export const dynamic = "force-dynamic";

type Ctx = Awaited<ReturnType<typeof getAppContext>>;

/** This brand's own numbers. `hasActivity` is false until something has been scheduled or published. */
async function loadDashboard({ supabase, org, brand }: Ctx): Promise<{ data: DashboardData; hasActivity: boolean }> {
  const week = emptyWeek();
  const monthStart = `${week[0]!.key.slice(0, 7)}-01T00:00:00Z`;

  const items = (columns: string, opts?: { count: "exact"; head: true }) => {
    const q = supabase.from("content_items").select(columns, opts).eq("org_id", org.id);
    return brand ? q.eq("brand_id", brand.id) : q;
  };
  const posts = (columns: string, opts?: { count: "exact"; head: true }) => {
    const q = supabase.from("scheduled_posts").select(columns, opts).eq("org_id", org.id);
    return brand ? q.eq("brand_id", brand.id) : q;
  };
  let analytics = supabase.from("post_analytics").select("engagement").eq("org_id", org.id);
  let accounts = supabase.from("social_accounts").select("id, platform, status").eq("org_id", org.id);
  if (brand) {
    analytics = analytics.eq("brand_id", brand.id);
    accounts = accounts.eq("brand_id", brand.id);
  }

  const [approved, pending, published, activity, upcoming, recent, engagement, connected] = await Promise.all([
    items("id", { count: "exact", head: true }).eq("status", "approved"),
    items("id", { count: "exact", head: true }).eq("status", "in_review"),
    posts("id", { count: "exact", head: true }).eq("status", "published").gte("published_at", monthStart),
    posts("id", { count: "exact", head: true }).in("status", ["scheduled", "published"]),
    posts("caption, social_account_id, scheduled_for").in("status", ["scheduled", "published"]).gte("scheduled_for", `${week[0]!.key}T00:00:00Z`).lte("scheduled_for", `${week[6]!.key}T23:59:59Z`).order("scheduled_for"),
    items("id, title, platform, status").order("updated_at", { ascending: false }).limit(4),
    analytics,
    accounts,
  ]);

  const rows = <T,>(res: { data: unknown }) => (res.data ?? []) as T[];
  const channels = rows<{ id: string; platform: string; status: string }>(connected);
  // "linkedin_page" is still LinkedIn here.
  const family = (platform: string) => platform.split("_")[0]!;
  const platformOf = new Map(channels.map((a) => [a.id, family(a.platform)]));

  for (const p of rows<{ caption: string | null; social_account_id: string; scheduled_for: string }>(upcoming)) {
    week.find((d) => d.key === p.scheduled_for.slice(0, 10))?.items.push({ title: p.caption || "Untitled post", platform: platformOf.get(p.social_account_id) ?? "linkedin" });
  }

  // A post written without a platform still went somewhere: take it from the channel it was sent to.
  const latest = rows<{ id: string; title: string | null; platform: string | null; status: string }>(recent);
  const unplaced = latest.filter((r) => !r.platform).map((r) => r.id);
  const sentTo = new Map<string, string>();
  if (unplaced.length > 0) {
    const res = await posts("content_item_id, social_account_id").in("content_item_id", unplaced);
    for (const p of rows<{ content_item_id: string; social_account_id: string }>(res)) {
      const platform = platformOf.get(p.social_account_id);
      if (platform) sentTo.set(p.content_item_id, platform);
    }
  }

  return {
    hasActivity: (activity.count ?? 0) > 0,
    data: {
      approvedCount: approved.count ?? 0,
      pendingReviewCount: pending.count ?? 0,
      publishedThisMonth: published.count ?? 0,
      totalEngagement: rows<{ engagement: number | null }>(engagement).reduce((sum, r) => sum + (r.engagement ?? 0), 0),
      week,
      recent: latest.map((r) => ({ ...r, title: r.title || "Untitled post", platform: r.platform ?? sentTo.get(r.id) ?? null })),
      live: [...new Set(channels.filter((a) => a.status === "active").map((a) => family(a.platform)))],
    },
  };
}

/** What the workspace has so far, for the getting-started list. null when it cannot be read: then no list is shown. */
async function loadSetup({ supabase, org }: Ctx): Promise<SetupFacts | null> {
  const count = { count: "exact", head: true } as const;
  const [profiles, channels, reports, plans, posts, people, about] = await Promise.all([
    supabase.from("brand_profiles").select("brand_id", count).eq("org_id", org.id).or("description.not.is.null,website_url.not.is.null,products_services.not.is.null"),
    supabase.from("social_accounts").select("id", count).eq("org_id", org.id).neq("status", "disconnected"),
    supabase.from("intelligence_reports").select("id", count).eq("org_id", org.id).eq("status", "completed"),
    supabase.from("strategies").select("id", count).eq("org_id", org.id).eq("status", "approved"),
    supabase.from("content_items").select("id", count).eq("org_id", org.id),
    supabase.from("memberships").select("user_id", count).eq("org_id", org.id).eq("status", "active"),
    supabase.from("organizations").select("team_size").eq("id", org.id).single(),
  ]);
  if ([profiles, channels, reports, plans, posts, people, about].some((r) => r.error)) return null;
  return {
    hasBusinessProfile: (profiles.count ?? 0) > 0,
    channels: channels.count ?? 0,
    reports: reports.count ?? 0,
    approvedPlans: plans.count ?? 0,
    posts: posts.count ?? 0,
    people: people.count ?? 1,
    teamSize: about.data?.team_size ?? null,
  };
}

export default async function DashboardPage() {
  const ctx = await getAppContext();
  const { org, brand } = ctx;
  const seesBoard = ctx.features.some((f) => f.feature === "board" && f.level !== "none");
  const [loaded, setup, work] = await Promise.all([loadDashboard(ctx), loadSetup(ctx), seesBoard ? loadOpenWork(ctx) : null]);
  const steps = setup ? setupSteps(setup, ctx.role, ctx.features) : [];
  const isSample = !loaded.hasActivity;
  const data = isSample ? sampleDashboard() : loaded.data;

  return (
    <>
      <PageHeader
        title="Welcome back to"
        serifWord="Growth OS"
        subtitle={`${brand?.name || org.name} marketing on one system, end to end, one screen at a time.`}
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green">
              <Sparkles className="w-3 h-3" />
              <span>Growth OS</span>
            </Badge>
            {isSample && <Badge tone="orange">Sample data until your first post is scheduled</Badge>}
          </div>
        }
        actions={
          <div className="flex items-center gap-2">
            <Link href="/strategy" className="btn-ghost text-xs px-3.5 py-2 flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-secondary" />
              <span>Generate Strategy</span>
            </Link>
            <Link href="/publishing/new" className="btn-primary text-xs px-3.5 py-2 flex items-center gap-1.5 shadow-sm">
              <Plus className="w-4 h-4" />
              <span>Create Post</span>
            </Link>
          </div>
        }
      />

      {steps.length > 0 && <GettingStarted steps={steps} storageKey={`getting-started:${ctx.user.id}:${org.id}`} />}

      <div className="mt-6">
        <DashboardMetrics data={data} />
      </div>

      {/* The team's own tasks: always real, never sample figures. */}
      {work && (
        <div className="mt-4">
          <TeamStrip tickets={work.tickets} people={work.people} />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-4 mt-4">
        <ThisWeekStrip week={data.week} />
        <div className="flex flex-col gap-4">
          <RecentActivity rows={data.recent} />
          <ConnectedPlatforms live={data.live} />
        </div>
      </div>

      {/* Quick links to the main engines, limited to what this person can open */}
      <PipelineCards features={ctx.features} />
    </>
  );
}
