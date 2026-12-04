import { analyticsRange, type AnalyticsRow } from "@growth-os/shared";
import type { PostAnalytics } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { AnalyticsView, type ChannelProblem } from "@/components/analytics/AnalyticsView";

export const dynamic = "force-dynamic";

/** The database returns at most this many rows in one read. */
const MAX_ROWS = 1000;

type Params = Promise<{ range?: string; from?: string; to?: string }>;

export default async function AnalyticsPage({ searchParams }: { searchParams: Params }) {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const params = await searchParams;
  const range = analyticsRange(params, new Date());

  const level = ctx.features.find((f) => f.feature === "analytics")?.level;
  const noAccess = level === "none";

  let rows: AnalyticsRow[] = [];
  let truncated = false;
  let lastSyncedAt: string | null = null;
  let updating = false;
  let testData = false;
  const problems: ChannelProblem[] = [];
  let historyDays: number | null = null;

  if (brand && !noAccess) {
    // Row-level security decides who sees these and how far back the plan goes.
    const [numbers, states, accounts, limit] = await Promise.all([
      supabase
        .from("post_analytics")
        .select("*")
        .eq("org_id", org.id)
        .eq("brand_id", brand.id)
        .gte("published_at", range.from)
        .lte("published_at", range.to)
        .order("published_at", { ascending: false })
        .limit(MAX_ROWS),
      supabase.from("analytics_sync_state").select("*").eq("org_id", org.id).eq("brand_id", brand.id),
      supabase.from("social_accounts").select("id, display_name, provider, status").eq("org_id", org.id).eq("brand_id", brand.id),
      supabase.from("plan_limits").select("value").eq("plan_id", org.plan_id).eq("key", "history_days").maybeSingle(),
    ]);
    // A failed read shows the error page, never an empty screen that looks like "no results".
    const failed = numbers.error ?? states.error ?? accounts.error ?? limit.error;
    if (failed) throw new Error(`Could not load analytics: ${failed.message}`);

    const found = (numbers.data ?? []) as PostAnalytics[];
    truncated = found.length === MAX_ROWS;
    historyDays = limit.data?.value ?? null;

    // Names for the posts: the content's title, otherwise the first line of what was sent.
    const labels = new Map<string, string>();
    const ids = found.map((r) => r.scheduled_post_id);
    for (let i = 0; i < ids.length; i += 150) {
      const { data: posts, error } = await supabase
        .from("scheduled_posts")
        .select("id, caption, content_item_id")
        .eq("org_id", org.id)
        .in("id", ids.slice(i, i + 150));
      if (error) throw new Error(`Could not load the posts: ${error.message}`);
      const contentIds = [...new Set((posts ?? []).flatMap((p) => (p.content_item_id ? [p.content_item_id] : [])))];
      const titles = new Map<string, string>();
      if (contentIds.length > 0) {
        const { data: items, error: itemErr } = await supabase.from("content_items").select("id, title").eq("org_id", org.id).in("id", contentIds);
        if (itemErr) throw new Error(`Could not load the post titles: ${itemErr.message}`);
        for (const c of items ?? []) if (c.title?.trim()) titles.set(c.id, c.title.trim());
      }
      for (const p of posts ?? []) {
        const label = (p.content_item_id && titles.get(p.content_item_id)) || p.caption.trim().split("\n")[0]?.slice(0, 120);
        if (label) labels.set(p.id, label);
      }
    }

    rows = found.map((r) => ({
      id: r.id,
      title: labels.get(r.scheduled_post_id) ?? "Post without text",
      platform: r.platform,
      publishedAt: new Date(r.published_at).toISOString(),
      impressions: r.impressions,
      reach: r.reach,
      likes: r.likes,
      comments: r.comments,
      shares: r.shares,
      saves: r.saves,
      videoViews: r.video_views,
      clicks: r.clicks,
      engagement: r.engagement,
      engagementRate: r.engagement_rate === null ? null : Number(r.engagement_rate),
    }));

    const now = Date.now();
    const names = new Map((accounts.data ?? []).map((a) => [a.id, a]));
    testData = (accounts.data ?? []).some((a) => a.provider === "fake");
    for (const s of states.data ?? []) {
      const account = names.get(s.social_account_id);
      if (s.last_synced_at && (!lastSyncedAt || s.last_synced_at > lastSyncedAt)) lastSyncedAt = s.last_synced_at;
      if (s.status === "running" || (account?.status === "active" && Date.parse(s.next_sync_at) <= now)) updating = true;
      if (s.status === "failed" && s.last_error) problems.push({ channel: account?.display_name ?? "A channel", message: s.last_error });
    }
    for (const a of accounts.data ?? []) {
      if (a.status === "needs_reconnect" && !problems.some((p) => p.channel === a.display_name)) {
        problems.push({ channel: a.display_name, message: "Reconnect this channel to update its numbers." });
      }
    }
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Performance"
        serifWord="analytics"
        subtitle="Track engagement, platform performance and top posts across your channels."
      />
      <AnalyticsView
        brands={ctx.brands}
        brandId={brand?.id ?? null}
        noAccess={noAccess}
        range={range}
        rows={rows}
        truncated={truncated}
        lastSyncedAt={lastSyncedAt}
        updating={updating}
        problems={problems}
        testData={testData}
        historyDays={historyDays}
      />
    </AppShell>
  );
}
