"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  BellRing,
  Clock,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type {
  Brand,
  TrendEvent,
  TrendRule,
  TrendWatch,
  TrendWatchRun,
} from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import {
  deleteWatchAction,
  runWatchNowAction,
  updateWatchAction,
} from "@/app/trend-alerts/actions";
import { WatchFormModal } from "./WatchFormModal";
import { StoriesFeed } from "./StoriesFeed";
import { RulesPanel } from "./RulesPanel";
import {
  WATCH_STATUS_META,
  formatFrequency,
  formatRelativeTime,
} from "./watch-utils";

interface TrendAlertsViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  watches: TrendWatch[];
  rules: TrendRule[];
  events: TrendEvent[];
  runs: TrendWatchRun[];
}

export function TrendAlertsView({
  brands,
  defaultBrandId,
  watches,
  rules,
  events,
  runs,
}: TrendAlertsViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedWatchId, setSelectedWatchId] = useState<string | null>(
    watches[0]?.id ?? null,
  );
  const [activeTab, setActiveTab] = useState<"stories" | "rules">("stories");
  const [formOpen, setFormOpen] = useState(false);
  const [editingWatch, setEditingWatch] = useState<TrendWatch | null>(null);
  const [deletingWatch, setDeletingWatch] = useState<TrendWatch | null>(null);
  const [activeJobs, setActiveJobs] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const r of runs) {
      if (r.status === "running" && r.job_id && !map[r.watch_id]) {
        map[r.watch_id] = r.job_id;
      }
    }
    return map;
  });

  const activeWatch = useMemo(
    () => watches.find((w) => w.id === selectedWatchId) ?? watches[0] ?? null,
    [watches, selectedWatchId],
  );

  const visibleEvents = useMemo(() => {
    if (!activeWatch) return events;
    return events.filter((e) => e.watch_id === activeWatch.id);
  }, [events, activeWatch]);

  const latestRunByWatch = useMemo(() => {
    const map = new Map<string, TrendWatchRun>();
    for (const r of runs) {
      if (!map.has(r.watch_id)) map.set(r.watch_id, r);
    }
    return map;
  }, [runs]);

  if (!defaultBrandId || brands.length === 0) {
    return (
      <EmptyState
        icon={<BellRing className="h-5 w-5" />}
        title="Create a brand first"
        hint="Trend watches belong to a brand. Add a brand in settings, then come back to set up watches."
      />
    );
  }

  function handleCheckNow(watch: TrendWatch) {
    startTransition(async () => {
      const res = await runWatchNowAction({ watchId: watch.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setActiveJobs((prev) => ({ ...prev, [watch.id]: res.data.jobId }));
      notify(`Checking "${watch.name}"…`, "success");
      router.refresh();
    });
  }

  function handleToggleStatus(watch: TrendWatch) {
    if (watch.status === "budget_paused") {
      notify(
        "This watch reached its monthly budget. Raise the monthly budget to resume it.",
        "error",
      );
      return;
    }
    const nextStatus = watch.status === "paused" ? "active" : "paused";
    startTransition(async () => {
      const res = await updateWatchAction({
        watchId: watch.id,
        status: nextStatus,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(nextStatus === "active" ? "Watch resumed" : "Watch paused", "success");
      router.refresh();
    });
  }

  function handleConfirmDelete() {
    if (!deletingWatch) return;
    startTransition(async () => {
      const res = await deleteWatchAction({ watchId: deletingWatch.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        setDeletingWatch(null);
        return;
      }
      notify("Watch deleted", "success");
      if (selectedWatchId === deletingWatch.id) {
        setSelectedWatchId(watches.find((w) => w.id !== deletingWatch.id)?.id ?? null);
      }
      setDeletingWatch(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Watches ({watches.length})
          </h2>
          <p className="text-xs text-muted-foreground">
            Monitor Google News and RSS feeds on a schedule with a strict monthly credit cap.
          </p>
        </div>

        <Button
          onClick={() => {
            setEditingWatch(null);
            setFormOpen(true);
          }}
          className="min-h-[40px]"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          New watch
        </Button>
      </div>

      {watches.length === 0 ? (
        <EmptyState
          icon={<BellRing className="h-5 w-5" />}
          title="No trend watches yet"
          hint="Create your first watch to track industry news, competitors, or RSS feeds."
          action={
            <Button
              onClick={() => {
                setEditingWatch(null);
                setFormOpen(true);
              }}
              className="min-h-[40px]"
            >
              Create watch
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            {watches.map((watch) => {
              const isSelected = activeWatch?.id === watch.id;
              const statusMeta = WATCH_STATUS_META[watch.status];
              const pct = Math.min(
                100,
                Math.round(
                  (watch.spent_credits_month / Math.max(1, watch.monthly_budget_credits)) *
                    100,
                ),
              );
              const jobId = activeJobs[watch.id];
              const latestRun = latestRunByWatch.get(watch.id);

              return (
                <Card
                  key={watch.id}
                  className={`space-y-3 p-4 transition-colors ${
                    isSelected ? "border-primary ring-1 ring-primary/40" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedWatchId(watch.id)}
                      className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {watch.name}
                        </span>
                        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                      </div>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Clock className="h-3.5 w-3.5 flex-shrink-0" />
                        <span>{formatFrequency(watch.frequency_minutes)}</span>
                        <span>·</span>
                        <span>
                          Last checked{" "}
                          {formatRelativeTime(watch.last_run_at, "never")}
                        </span>
                      </p>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={watch.status === "active"}
                        aria-label={
                          watch.status === "active"
                            ? `Pause ${watch.name}`
                            : `Resume ${watch.name}`
                        }
                        disabled={isPending}
                        onClick={() => handleToggleStatus(watch)}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-border bg-background text-foreground hover:bg-fill-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                        title={
                          watch.status === "active" ? "Pause watch" : "Resume watch"
                        }
                      >
                        {watch.status === "active" ? (
                          <Pause className="h-4 w-4" />
                        ) : (
                          <Play className="h-4 w-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        aria-label={`Edit ${watch.name}`}
                        onClick={() => {
                          setEditingWatch(watch);
                          setFormOpen(true);
                        }}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-fill-tertiary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        title="Edit watch"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        aria-label={`Delete ${watch.name}`}
                        onClick={() => setDeletingWatch(watch)}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-fill-tertiary hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        title="Delete watch"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {watch.keywords.map((kw) => (
                      <Badge key={kw} tone="grey">
                        {kw}
                      </Badge>
                    ))}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Monthly credits</span>
                      <span className="font-medium text-foreground">
                        {watch.spent_credits_month} / {watch.monthly_budget_credits}
                      </span>
                    </div>
                    <div
                      className="h-2 overflow-hidden rounded-full bg-fill-tertiary"
                      role="progressbar"
                      aria-valuenow={watch.spent_credits_month}
                      aria-valuemin={0}
                      aria-valuemax={watch.monthly_budget_credits}
                      aria-label="Monthly credit budget used"
                    >
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct >= 90 ? "bg-destructive" : "bg-primary"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {latestRun?.status === "failed" && latestRun.error_message && (
                    <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                      Last check failed: {latestRun.error_message}
                    </p>
                  )}

                  {jobId && (
                    <JobProgress
                      jobId={jobId}
                      label={`Checking ${watch.name}`}
                      onRetry={() => handleCheckNow(watch)}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedWatchId(watch.id)}
                      className="min-h-[40px] text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                    >
                      {isSelected ? "Showing stories & rules" : "View stories & rules"}
                    </button>

                    <Button
                      variant="ghost"
                      onClick={() => handleCheckNow(watch)}
                      disabled={isPending}
                      className="min-h-[40px]"
                    >
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      Check now
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>

          <div className="space-y-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
              <div className="flex gap-2" role="tablist" aria-label="Watch details">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "stories"}
                  onClick={() => setActiveTab("stories")}
                  className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    activeTab === "stories"
                      ? "bg-primary text-ctaText"
                      : "bg-fill-tertiary text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Stories ({visibleEvents.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "rules"}
                  onClick={() => setActiveTab("rules")}
                  className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    activeTab === "rules"
                      ? "bg-primary text-ctaText"
                      : "bg-fill-tertiary text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Alert rules
                </button>
              </div>

              {activeWatch && (
                <span className="text-xs text-muted-foreground">
                  Selected: <strong className="text-foreground">{activeWatch.name}</strong>
                </span>
              )}
            </div>

            {activeTab === "stories" ? (
              <StoriesFeed
                events={visibleEvents}
                selectedWatchName={activeWatch?.name}
              />
            ) : (
              <RulesPanel
                rules={rules}
                watches={watches}
                selectedWatchId={activeWatch?.id ?? null}
                onChanged={() => router.refresh()}
              />
            )}
          </div>
        </div>
      )}

      <WatchFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        brands={brands}
        defaultBrandId={defaultBrandId}
        editingWatch={editingWatch}
        onSaved={(watchId) => {
          setSelectedWatchId(watchId);
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingWatch)}
        title="Delete trend watch"
        message={
          deletingWatch
            ? `Delete "${deletingWatch.name}"? Its rules and discovered stories for this watch will also be removed.`
            : ""
        }
        confirmLabel="Delete watch"
        destructive
        busy={isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingWatch(null)}
      />
    </div>
  );
}

