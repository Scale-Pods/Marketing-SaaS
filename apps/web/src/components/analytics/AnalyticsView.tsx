"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import {
  Activity,
  AlertCircle,
  BarChart3,
  Download,
  Eye,
  Heart,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Trophy,
} from "lucide-react";
import { analyticsCsv, filterByChannel, summarizeAnalytics, type AnalyticsRangeKey, type AnalyticsRow } from "@growth-os/shared";
import type { Brand } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { MetricTile } from "@/components/ui/MetricTile";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { useCan } from "@/components/Permissions";
import { refreshAnalyticsAction } from "@/app/analytics/actions";
import { PlatformBarChart, TrendLineChart } from "./AnalyticsCharts";
import { PostDrilldownDrawer, type TopPostMetric } from "./PostDrilldownDrawer";

export interface ChannelProblem {
  channel: string;
  message: string;
}

interface AnalyticsViewProps {
  brands: Brand[];
  brandId: string | null;
  noAccess: boolean;
  range: { range: AnalyticsRangeKey; from: string; to: string };
  rows: AnalyticsRow[];
  truncated: boolean;
  lastSyncedAt: string | null;
  /** A sync is running or waiting to start. */
  updating: boolean;
  problems: ChannelProblem[];
  /** Channels connected through the pretend provider: the numbers are made up. */
  testData: boolean;
  /** How far back the plan shows (-1 = no limit). */
  historyDays: number | null;
}

const EMPTY_MSG = "No published posts with results in these dates. Numbers appear within 12 hours of a post going out.";
const FIELD_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
const POLL_MS = 5000;
const MAX_POLLS = 24;

const CHANNEL_NAMES: Record<string, string> = { linkedin: "LinkedIn", youtube: "YouTube", tiktok: "TikTok" };
const channelName = (c: string) => CHANNEL_NAMES[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, " ");

export function AnalyticsView({
  brands,
  brandId,
  noAccess,
  range,
  rows,
  truncated,
  lastSyncedAt,
  updating,
  problems,
  testData,
  historyDays,
}: AnalyticsViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const refresh = useCan("analytics", "edit");
  const [isPending, startTransition] = useTransition();

  const [channel, setChannel] = useState("all");
  const [rangeChoice, setRangeChoice] = useState<AnalyticsRangeKey>(range.range);
  const [customStart, setCustomStart] = useState(range.from.slice(0, 10));
  const [customEnd, setCustomEnd] = useState(range.to.slice(0, 10));
  const [selectedPost, setSelectedPost] = useState<TopPostMetric | null>(null);

  // While the worker is fetching, look again every few seconds (for about two minutes, then leave it).
  useEffect(() => {
    if (!updating) return;
    let polls = 0;
    const timer = setInterval(() => {
      if (++polls >= MAX_POLLS) clearInterval(timer);
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [updating, router]);

  if (noAccess) {
    return (
      <EmptyState
        icon={<BarChart3 className="h-5 w-5" />}
        title="You do not have access to analytics"
        hint="An admin can grant it in Team & access."
      />
    );
  }
  if (brands.length === 0 || !brandId) {
    return (
      <EmptyState
        icon={<BarChart3 className="h-5 w-5" />}
        title="Create a brand first"
        hint="Analytics are tracked per brand once you connect channels and publish posts."
      />
    );
  }

  const summary = summarizeAnalytics(rows, summaryChannel(rows, channel));
  const shown = filterByChannel(rows, summaryChannel(rows, channel));
  const { metrics } = summary;
  const olderThanPlan =
    historyDays !== null && historyDays > 0 && Date.now() - Date.parse(range.from) > (historyDays + 1) * 86_400_000;

  function chooseRange(next: AnalyticsRangeKey) {
    setRangeChoice(next);
    if (next !== "custom") router.push(`/analytics?range=${next}`);
  }

  function chooseBrand(id: string) {
    // The same switch as the one in the sidebar, so the whole app stays on one brand.
    document.cookie = `active_brand_id=${id}; path=/; max-age=31536000; SameSite=Lax`;
    window.location.reload();
  }

  function handleRefresh() {
    startTransition(async () => {
      const res = await refreshAnalyticsAction({ brandId });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Asked for new numbers. They usually arrive within a minute or two.", "success");
        router.refresh();
      }
    });
  }

  function exportCsv() {
    const url = URL.createObjectURL(new Blob(["\uFEFF", analyticsCsv(shown)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `analytics-${range.from.slice(0, 10)}-to-${range.to.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {testData && (
        <p className="rounded-xl border border-glass-border bg-panel/60 px-4 py-3 text-xs text-muted-foreground">
          Test channels are connected: their numbers are made up and do not come from a real platform.
        </p>
      )}

      {problems.length > 0 && (
        <div role="alert" className="space-y-1 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-foreground">
          {problems.map((p) => (
            <p key={`${p.channel}:${p.message}`} className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
              <span>
                <span className="font-semibold">{p.channel}:</span> {p.message}
              </span>
            </p>
          ))}
        </div>
      )}

      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="analytics-brand" className="text-xs font-semibold text-foreground">
                Brand
              </label>
              <select id="analytics-brand" value={brandId} onChange={(e) => chooseBrand(e.target.value)} className={FIELD_CLASS}>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="analytics-range" className="text-xs font-semibold text-foreground">
                Date range
              </label>
              <select
                id="analytics-range"
                value={rangeChoice}
                onChange={(e) => chooseRange(e.target.value as AnalyticsRangeKey)}
                className={FIELD_CLASS}
              >
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="90d">Last 90 days</option>
                <option value="custom">Custom range</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="analytics-channel" className="text-xs font-semibold text-foreground">
                Channel
              </label>
              <select
                id="analytics-channel"
                value={summaryChannel(rows, channel)}
                onChange={(e) => setChannel(e.target.value)}
                className={`${FIELD_CLASS} capitalize`}
              >
                <option value="all">All channels</option>
                {summary.platforms.map((c) => (
                  <option key={c} value={c} className="capitalize">
                    {channelName(c)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col items-start gap-1 sm:items-end">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" onClick={exportCsv} disabled={shown.length === 0} className="min-h-[40px]">
                <Download className="mr-1.5 h-4 w-4" />
                Export CSV
              </Button>
              <Button
                type="button"
                variant="ghost"
                loading={isPending}
                disabled={!refresh.allowed}
                title={refresh.reason ?? undefined}
                onClick={handleRefresh}
                className="min-h-[40px]"
              >
                <RefreshCw className="mr-1.5 h-4 w-4" />
                Refresh now
              </Button>
            </div>
            <span className="text-[11px] text-muted-foreground" aria-live="polite" suppressHydrationWarning>
              {updating
                ? "Updating…"
                : `Last sync: ${lastSyncedAt ? formatDistanceToNow(new Date(lastSyncedAt), { addSuffix: true }) : "never"}`}
            </span>
          </div>
        </div>

        {rangeChoice === "custom" && (
          <form
            className="flex flex-wrap items-end gap-3 border-t border-glass-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(`/analytics?range=custom&from=${customStart}&to=${customEnd}`);
            }}
          >
            <div className="space-y-1">
              <label htmlFor="analytics-start" className="text-xs font-semibold text-foreground">
                From
              </label>
              <input id="analytics-start" type="date" required value={customStart} onChange={(e) => setCustomStart(e.target.value)} className={FIELD_CLASS} />
            </div>
            <div className="space-y-1">
              <label htmlFor="analytics-end" className="text-xs font-semibold text-foreground">
                To
              </label>
              <input id="analytics-end" type="date" required value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className={FIELD_CLASS} />
            </div>
            <Button type="submit" variant="ghost" className="min-h-[40px]">
              Show
            </Button>
          </form>
        )}

        {(olderThanPlan || truncated) && (
          <p className="text-[11px] text-muted-foreground">
            {olderThanPlan && `Your plan shows the last ${historyDays} days. `}
            {truncated && "Only the newest 1,000 posts in these dates are counted. Choose a shorter range to see them all."}
          </p>
        )}
      </Card>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricTile
          label="Total engagement"
          value={metrics ? metrics.totalEngagement.toLocaleString("en-US") : "0"}
          subtext={metrics ? "Likes, comments, shares and saves" : "Awaiting published posts"}
          accent="green"
          icon={<Activity className="h-4 w-4" />}
        />
        <MetricTile
          label="Likes"
          value={metrics ? metrics.likes.toLocaleString("en-US") : "0"}
          subtext={metrics ? "Posts sent in these dates" : "Awaiting published posts"}
          accent="blue"
          icon={<Heart className="h-4 w-4" />}
        />
        <MetricTile
          label="Comments"
          value={metrics ? metrics.comments.toLocaleString("en-US") : "0"}
          subtext={metrics ? "Posts sent in these dates" : "Awaiting published posts"}
          accent="orange"
          icon={<MessageCircle className="h-4 w-4" />}
        />
        <MetricTile
          label="Views / reach"
          value={metrics ? metrics.views.toLocaleString("en-US") : "0"}
          subtext={metrics ? "Video views, impressions or reach" : "Awaiting published posts"}
          accent="blue"
          icon={<Eye className="h-4 w-4" />}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PlatformBarChart data={summary.byPlatform.map((p) => ({ ...p, platform: channelName(p.platform) }))} />
        <TrendLineChart data={summary.trend} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="space-y-4 p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-foreground">Top posts</h2>
            <Trophy className="h-4 w-4 text-primary" />
          </div>

          {summary.topPosts.length === 0 ? (
            <EmptyState icon={<Trophy className="h-5 w-5" />} title="No top posts yet" hint={EMPTY_MSG} className="p-6" />
          ) : (
            <div className="space-y-2">
              {summary.topPosts.map((post) => (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => setSelectedPost({ ...post, platform: channelName(post.platform) })}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-glass-border bg-panel/50 px-4 py-3 text-left transition-colors hover:bg-panel/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-semibold text-foreground">{post.title}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Badge tone="blue" className="capitalize">
                        {channelName(post.platform)}
                      </Badge>
                      <span>{post.views.toLocaleString("en-US")} views</span>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold text-primary">{post.engagement.toLocaleString("en-US")}</span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <h2 className="text-base font-bold text-foreground">AI insights</h2>
          </div>
          <EmptyState
            icon={<Sparkles className="h-5 w-5" />}
            title="Not available yet"
            hint="Advice on what works and when to post is coming. It will need at least 10 posts with results."
            className="p-6"
          />
        </Card>
      </div>

      <PostDrilldownDrawer post={selectedPost} onClose={() => setSelectedPost(null)} />
    </div>
  );
}

/** A channel that has no posts in the new dates falls back to all of them. */
function summaryChannel(rows: AnalyticsRow[], channel: string): string {
  return channel === "all" || rows.some((r) => r.platform === channel) ? channel : "all";
}
