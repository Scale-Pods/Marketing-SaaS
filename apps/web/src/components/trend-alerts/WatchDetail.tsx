"use client";

import { moneyNote } from "@growth-os/shared";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Clock, Coins, Pause, Pencil, Play, Send, Trash2, Zap } from "lucide-react";
import type { Brand, TrendEvent, TrendRule, TrendWatch, TrendWatchRun } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MetricTile } from "@/components/ui/MetricTile";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { deleteWatchAction, runWatchNowAction, updateWatchAction } from "@/app/(app)/trend-alerts/actions";
import { Chip } from "./Chip";
import { FeedTab, type Coverage, type FilteredItem } from "./FeedTab";
import { HistoryTab } from "./HistoryTab";
import { RulesTab } from "./RulesTab";
import { TrendTab, type DayCount } from "./TrendTab";
import { WatchFormModal } from "./WatchFormModal";
import { formatFrequency, nextCheck, shortAgo, watchStatus } from "./watch-utils";

interface WatchDetailProps {
  watch: TrendWatch;
  brands: Brand[];
  runs: TrendWatchRun[];
  events: TrendEvent[];
  coverage: Record<string, Coverage[]>;
  filtered: FilteredItem[];
  stats: DayCount[];
  rules: TrendRule[];
  suggestedKeywordsByBrand: Record<string, string[]>;
}

type Tab = "feed" | "trend" | "rules" | "history";
const TABS: { key: Tab; label: string }[] = [
  { key: "feed", label: "Feed" },
  { key: "trend", label: "Trend" },
  { key: "rules", label: "Alert rules" },
  { key: "history", label: "Check history" },
];

export function WatchDetail({ watch, brands, runs, events, coverage, filtered, stats, rules, suggestedKeywordsByBrand }: WatchDetailProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [tab, setTab] = useState<Tab>("feed");
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [startedJob, setStartedJob] = useState<string | null>(null);

  const latestRun = runs[0] ?? null;
  const jobId = startedJob ?? (latestRun?.status === "running" ? latestRun.job_id : null);
  const { finished } = useJob(jobId);
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (jobId && finished && refreshedFor.current !== jobId) {
      refreshedFor.current = jobId;
      router.refresh();
    }
  }, [jobId, finished, router]);

  const checking = Boolean(jobId) && !finished;
  const status = watchStatus(watch, checking ? { status: "running" } : latestRun);
  const weekAgo = Date.now() - 7 * 86_400_000;
  const week = runs.filter((r) => new Date(r.started_at).getTime() >= weekAgo);

  function runNow() {
    startTransition(async () => {
      const res = await runWatchNowAction({ watchId: watch.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setStartedJob(res.data.jobId);
      notify("Check started. Results show up here in about a minute.", "success");
      router.refresh();
    });
  }

  function togglePause() {
    const next = watch.status === "active" ? "paused" : "active";
    startTransition(async () => {
      const res = await updateWatchAction({ watchId: watch.id, status: next });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(next === "active" ? "Watch item resumed" : "Watch item paused", "success");
      router.refresh();
    });
  }

  function remove() {
    startTransition(async () => {
      const res = await deleteWatchAction({ watchId: watch.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        setDeleting(false);
        return;
      }
      notify("Watch item deleted", "success");
      router.push("/trend-alerts");
    });
  }

  return (
    <div className="space-y-5">
      <Link href="/trend-alerts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
        <ArrowLeft className="h-3.5 w-3.5" /> All watch items
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-2xl space-y-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">{watch.name}</h2>
          {watch.description && <p className="text-sm text-muted-foreground">{watch.description}</p>}
          <div className="flex flex-wrap gap-1.5" aria-label="Keywords and sources">
            {watch.keywords.map((k) => (
              <span key={k} className="badge !normal-case">
                {k}
              </span>
            ))}
            {watch.sources.map((s) => (
              <Badge key={s} tone="grey">
                {s}
              </Badge>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={runNow} loading={isPending} disabled={checking || watch.status !== "active"} className="min-h-[40px]">
            <Play className="mr-1.5 h-4 w-4" /> {checking ? "Checking…" : "Run now"}
          </Button>
          {watch.status !== "budget_paused" && (
            <Button variant="ghost" onClick={togglePause} disabled={isPending} className="min-h-[40px]">
              {watch.status === "active" ? <Pause className="mr-1.5 h-4 w-4" /> : <Play className="mr-1.5 h-4 w-4" />}
              {watch.status === "active" ? "Pause" : "Resume"}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setEditing(true)} className="min-h-[40px]">
            <Pencil className="mr-1.5 h-4 w-4" /> Edit
          </Button>
          <Button variant="ghost" onClick={() => setDeleting(true)} aria-label="Delete watch item" className="min-h-[40px]">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <MetricTile icon={<Zap />} label="New stories (7 days)" value={week.reduce((n, r) => n + r.kept, 0)} />
        <MetricTile icon={<Send />} accent="blue" label="Alerts (7 days)" value={week.reduce((n, r) => n + r.alerts, 0)} />
        <MetricTile icon={<Coins />} accent="orange" label="Credits this month" value={watch.spent_credits_month} subtext={`of ${watch.monthly_budget_credits} budget${moneyNote(watch.spent_credits_month)}`} />
        <MetricTile icon={<Clock />} label="Last check" value={shortAgo(watch.last_run_at)} subtext={`${formatFrequency(watch.frequency_minutes)} · next ${nextCheck(watch)}`} />
      </div>

      {jobId && !finished && <JobProgress jobId={jobId} label={`Checking ${watch.name}`} onRetry={runNow} />}

      {latestRun?.status === "failed" && latestRun.error_message && (
        <div role="alert" className="panel flex items-start gap-2 !bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>The last check failed: {latestRun.error_message}</span>
        </div>
      )}
      {watch.status === "budget_paused" && (
        <div className="panel p-3 text-sm text-muted-foreground">This watch used its monthly credit budget. Raise the budget with Edit, or it restarts next month.</div>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Watch item">
        {TABS.map((t) => (
          <Chip key={t.key} role="tab" active={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}
          </Chip>
        ))}
      </div>

      {tab === "feed" && <FeedTab events={events} coverage={coverage} filtered={filtered} checking={checking} />}
      {tab === "trend" && <TrendTab stats={stats} events={events} />}
      {tab === "rules" && <RulesTab watchId={watch.id} rules={rules} onChanged={() => router.refresh()} />}
      {tab === "history" && <HistoryTab runs={runs} />}

      <WatchFormModal
        open={editing}
        onClose={() => setEditing(false)}
        brands={brands}
        defaultBrandId={watch.brand_id}
        editingWatch={watch}
        suggestedKeywordsByBrand={suggestedKeywordsByBrand}
        onSaved={() => router.refresh()}
      />
      <ConfirmDialog
        open={deleting}
        title="Delete watch item"
        message={`Delete "${watch.name}"? Its stories, history and rules are deleted too. This cannot be undone.`}
        confirmLabel="Delete watch item"
        destructive
        busy={isPending}
        onConfirm={remove}
        onCancel={() => setDeleting(false)}
      />
    </div>
  );
}
