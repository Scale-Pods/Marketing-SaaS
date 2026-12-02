"use client";

import { useState, useTransition } from "react";
import { formatDistanceToNow } from "date-fns";
import {
  Activity,
  BarChart3,
  Eye,
  Heart,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Trophy,
} from "lucide-react";
import type { Brand } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { MetricTile } from "@/components/ui/MetricTile";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { generateInsights, refreshAnalytics } from "./pending-actions";
import {
  PlatformBarChart,
  TrendLineChart,
  type PlatformMetricPoint,
  type TrendMetricPoint,
} from "./AnalyticsCharts";
import {
  PostDrilldownDrawer,
  type TopPostMetric,
} from "./PostDrilldownDrawer";

export interface AnalyticsSummaryMetrics {
  totalEngagement: number;
  likes: number;
  comments: number;
  views: number;
}

export interface AnalyticsAiInsights {
  whatWorks: string;
  bestTimes: string;
  pillarBalance: { pillar: string; actualPct: number; targetPct: number }[];
}

interface AnalyticsViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  metrics?: AnalyticsSummaryMetrics | null;
  byPlatform?: PlatformMetricPoint[];
  trend?: TrendMetricPoint[];
  topPosts?: TopPostMetric[];
  insights?: AnalyticsAiInsights | null;
  lastSyncedAt?: string | null;
}

const EMPTY_MSG =
  "No published posts with results yet. Numbers appear here within 12 hours of your first post.";

const CHANNELS = ["all", "instagram", "linkedin", "facebook", "x", "youtube"] as const;

export function AnalyticsView({
  brands,
  defaultBrandId,
  metrics = null,
  byPlatform = [],
  trend = [],
  topPosts = [],
  insights = null,
  lastSyncedAt = null,
}: AnalyticsViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [dateRange, setDateRange] = useState<"7d" | "30d" | "90d" | "custom">("30d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [channel, setChannel] = useState<string>("all");
  const [selectedPost, setSelectedPost] = useState<TopPostMetric | null>(null);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<BarChart3 className="h-5 w-5" />}
        title="Create a brand first"
        hint="Analytics are tracked per brand once you connect channels and publish posts."
      />
    );
  }

  function handleRefresh() {
    startTransition(async () => {
      const res = await refreshAnalytics(selectedBrandId, dateRange);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Analytics refreshed", "success");
    });
  }

  function handleGenerateInsights() {
    startTransition(async () => {
      const res = await generateInsights(selectedBrandId, dateRange);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Insights generated", "success");
    });
  }

  const filteredPlatform =
    channel === "all"
      ? byPlatform
      : byPlatform.filter((p) => p.platform.toLowerCase() === channel);

  const filteredPosts =
    channel === "all"
      ? topPosts
      : topPosts.filter((p) => p.platform.toLowerCase() === channel);

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="analytics-brand" className="text-xs font-semibold text-foreground">
                Brand
              </label>
              <select
                id="analytics-brand"
                value={selectedBrandId}
                onChange={(e) => setSelectedBrandId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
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
                value={dateRange}
                onChange={(e) =>
                  setDateRange(e.target.value as "7d" | "30d" | "90d" | "custom")
                }
                className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {CHANNELS.map((c) => (
                  <option key={c} value={c} className="capitalize">
                    {c === "all" ? "All channels" : c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col items-start gap-1 sm:items-end">
            <Button
              type="button"
              variant="ghost"
              loading={isPending}
              onClick={handleRefresh}
              className="min-h-[40px]"
            >
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh now
            </Button>
            <span className="text-[11px] text-muted-foreground">
              Last sync:{" "}
              {lastSyncedAt
                ? formatDistanceToNow(new Date(lastSyncedAt), { addSuffix: true })
                : "Never synced"}
            </span>
          </div>
        </div>

        {dateRange === "custom" && (
          <div className="grid grid-cols-1 gap-3 border-t border-glass-border pt-3 sm:max-w-md sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="analytics-start" className="text-xs font-semibold text-foreground">
                From
              </label>
              <input
                id="analytics-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="analytics-end" className="text-xs font-semibold text-foreground">
                To
              </label>
              <input
                id="analytics-end"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricTile
          label="Total engagement"
          value={metrics ? metrics.totalEngagement.toLocaleString() : "0"}
          subtext={metrics ? "Likes + comments + shares" : "Awaiting published posts"}
          accent="green"
          icon={<Activity className="h-4 w-4" />}
        />
        <MetricTile
          label="Likes"
          value={metrics ? metrics.likes.toLocaleString() : "0"}
          subtext={metrics ? "Across selected range" : "Awaiting published posts"}
          accent="blue"
          icon={<Heart className="h-4 w-4" />}
        />
        <MetricTile
          label="Comments"
          value={metrics ? metrics.comments.toLocaleString() : "0"}
          subtext={metrics ? "Across selected range" : "Awaiting published posts"}
          accent="orange"
          icon={<MessageCircle className="h-4 w-4" />}
        />
        <MetricTile
          label="Views / reach"
          value={metrics ? metrics.views.toLocaleString() : "0"}
          subtext={metrics ? "Impressions & views" : "Awaiting published posts"}
          accent="blue"
          icon={<Eye className="h-4 w-4" />}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PlatformBarChart data={filteredPlatform} />
        <TrendLineChart data={trend} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="space-y-4 p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-foreground">Top posts</h2>
            <Trophy className="h-4 w-4 text-primary" />
          </div>

          {filteredPosts.length === 0 ? (
            <EmptyState
              icon={<Trophy className="h-5 w-5" />}
              title="No top posts yet"
              hint={EMPTY_MSG}
              className="p-6"
            />
          ) : (
            <div className="space-y-2">
              {filteredPosts.map((post) => (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => setSelectedPost(post)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-glass-border bg-panel/50 px-4 py-3 text-left transition-colors hover:bg-panel/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {post.title}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Badge tone="blue" className="capitalize">
                        {post.platform}
                      </Badge>
                      <span>{post.views.toLocaleString()} views</span>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold text-primary">
                    {post.engagement.toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h2 className="text-base font-bold text-foreground">AI insights</h2>
            </div>

            <Button
              type="button"
              variant="ghost"
              loading={isPending}
              onClick={handleGenerateInsights}
              className="min-h-[36px]"
            >
              Generate insights
            </Button>
          </div>

          {!insights ? (
            <EmptyState
              icon={<Sparkles className="h-5 w-5" />}
              title="No AI insights yet"
              hint={EMPTY_MSG}
              className="p-6"
            />
          ) : (
            <div className="space-y-4 text-xs">
              <div className="rounded-xl border border-glass-border bg-panel/50 p-3.5">
                <p className="font-semibold text-foreground">What works</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">
                  {insights.whatWorks}
                </p>
              </div>
              <div className="rounded-xl border border-glass-border bg-panel/50 p-3.5">
                <p className="font-semibold text-foreground">Best posting times</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">
                  {insights.bestTimes}
                </p>
              </div>
              {insights.pillarBalance.length > 0 && (
                <div className="space-y-2 rounded-xl border border-glass-border bg-panel/50 p-3.5">
                  <p className="font-semibold text-foreground">
                    Pillar balance vs target
                  </p>
                  {insights.pillarBalance.map((p) => (
                    <div key={p.pillar} className="flex justify-between">
                      <span className="text-foreground">{p.pillar}</span>
                      <span className="font-mono text-muted-foreground">
                        {p.actualPct}% / {p.targetPct}% target
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      <PostDrilldownDrawer
        post={selectedPost}
        onClose={() => setSelectedPost(null)}
      />
    </div>
  );
}
