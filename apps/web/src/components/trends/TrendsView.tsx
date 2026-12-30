"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";
import Link from "next/link";
import { AlertCircle, ArrowRight, BrainCircuit, Calendar, CheckCircle2, ChevronDown, ChevronUp, Clock, PlayCircle, Target, TrendingUp, X } from "lucide-react";
import { clsx } from "clsx";
import type { Brand, TrendRun, TrendSignal } from "@growth-os/db";
import type { TrendRange, TrendSource } from "@growth-os/shared";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { startTrendScanAction } from "@/app/research/actions";
import { ScanModal } from "./ScanModal";
import { SignalList, type SignalQuery } from "./SignalList";

interface TrendsViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  /** Newest first. */
  runs: TrendRun[];
  /** How many signals each run produced, for the History rows. */
  signalCountByRun: Record<string, number>;
  /** Each brand's newest finished Intelligence report: what a scan is based on. */
  reportByBrand: Record<string, { id: string; createdAt: string; topics: string[] }>;
}

const RUN_STATUS_META: Record<TrendRun["status"], { label: string; tone: BadgeTone }> = {
  pending: { label: "Pending", tone: "grey" },
  running: { label: "Running", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  partial: { label: "Partial", tone: "orange" },
  failed: { label: "Failed", tone: "orange" },
};

const RANGE_OPTIONS: { key: TrendRange; label: string }[] = [
  { key: "latest", label: "Latest scan" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom range" },
];

/** One finished scan in the History list: closed it shows the date and counts, open it shows the same signal grid as the main view. */
function HistoryRow({
  run,
  count,
  brandId,
  businessName,
  selectedIds,
  onToggleSelect,
}: {
  run: TrendRun;
  count: number;
  brandId: string;
  businessName: string;
  selectedIds: Set<string>;
  onToggleSelect: (sig: TrendSignal) => void;
}) {
  const [open, setOpen] = useState(false);
  const meta = RUN_STATUS_META[run.status];
  const sourceCount = Object.values(run.source_status ?? {}).filter((s) => s.ok).length;

  return (
    <Card className="!p-0 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-3 text-left transition-colors hover:bg-fill-secondary"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted-foreground">{format(new Date(run.created_at), "MMM d, yyyy 'at' h:mm a")}</span>
          {run.status !== "completed" && <Badge tone={meta.tone}>{meta.label}</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="grey">
            {count} signal{count === 1 ? "" : "s"} · {sourceCount} source{sourceCount === 1 ? "" : "s"}
          </Badge>
          {open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </div>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-4">
          {run.ai_summary && <p className="text-xs text-muted-foreground">{run.ai_summary}</p>}
          {run.error_message && <p className="text-xs text-destructive">{run.error_message}</p>}
          <SignalList
            query={{ brandId, range: "latest", runId: run.id }}
            businessName={businessName}
            showDate={false}
            selectedIds={selectedIds}
            onToggleSelect={onToggleSelect}
            emptyTitle="No signals from this scan"
          />
        </div>
      )}
    </Card>
  );
}

export function TrendsView({ brands, defaultBrandId, runs, signalCountByRun, reportByBrand }: TrendsViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [brandId, setBrandId] = useState(defaultBrandId ?? brands[0]?.id ?? "");
  const [range, setRange] = useState<TrendRange>("latest");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [jobByBrand, setJobByBrand] = useState<Record<string, string>>({});
  const [totalShown, setTotalShown] = useState<number | null>(null);
  const [strongest, setStrongest] = useState<TrendSignal[]>([]);
  // Picked trends stay picked while the filters change, so a strategy can mix trends from different days.
  const [selected, setSelected] = useState<Map<string, { source: string; topic: string }>>(new Map());

  const brand = brands.find((b) => b.id === brandId) ?? brands[0];
  const brandRuns = useMemo(() => runs.filter((r) => r.brand_id === brandId), [runs, brandId]);
  const latestRun = brandRuns[0] ?? null;
  const latestDone = brandRuns.find((r) => r.status === "completed" || r.status === "partial") ?? null;

  const activeJobId =
    jobByBrand[brandId] ?? (latestRun && (latestRun.status === "pending" || latestRun.status === "running") ? latestRun.job_id : null);
  const { finished } = useJob(activeJobId);
  const refreshedJobsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (activeJobId && finished && !refreshedJobsRef.current.has(activeJobId)) {
      refreshedJobsRef.current.add(activeJobId);
      router.refresh();
    }
  }, [activeJobId, finished, router]);

  const isScanning = isPending || latestRun?.status === "pending" || latestRun?.status === "running";

  const toggleSelect = (sig: TrendSignal) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(sig.id)) next.delete(sig.id);
      else next.set(sig.id, { source: sig.source, topic: sig.topic });
      return next;
    });
  const selectedIds = useMemo(() => new Set(selected.keys()), [selected]);

  const report = reportByBrand[brandId] ?? null;
  const topics = report?.topics ?? [];
  const canScan = topics.length > 0;

  function startScan(sources: TrendSource[], counts: Partial<Record<TrendSource, number>>, chosenTopics: string[], keywords: string[]) {
    startTransition(async () => {
      const res = await startTrendScanAction({ brandId, sources, counts, topics: chosenTopics, keywords });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setScanOpen(false);
      setJobByBrand((prev) => ({ ...prev, [brandId]: res.data.jobId }));
      notify("Scanning trends…", "success");
      router.refresh();
    });
  }

  if (brands.length === 0 || !brand) {
    return (
      <EmptyState
        icon={<TrendingUp className="h-5 w-5" />}
        title="Create a brand first"
        hint="Trend scans belong to a brand. Add a brand in settings, then come back to scan trends."
      />
    );
  }

  const isRangeView = range !== "latest";
  const needsStart = range === "custom" && !from;
  const mainQuery: SignalQuery = { brandId, range, from: from || undefined, to: to || undefined };
  const history = brandRuns.filter((r) => r.id !== latestDone?.id && r.status !== "pending" && r.status !== "running");

  return (
    <div className="space-y-6 pb-20">
      <PageHeader
        badge={
          <Badge tone="blue">
            <TrendingUp className="h-3 w-3" /> Trends
          </Badge>
        }
        title={`Trend Intelligence — ${brand.name}`}
        subtitle="Ranked by relevance and read from Reddit, Instagram, YouTube, X, LinkedIn, Google Search, Google Trends, Google News and Hacker News. Run a scan whenever you want fresh signals."
        actions={
          <Button
            variant="ghost"
            onClick={() => setScanOpen(true)}
            loading={isScanning}
            disabled={!canScan}
            title={canScan ? undefined : "Generate the Intelligence report first: scans search for the topics in it"}
          >
            <PlayCircle className="mr-1.5 h-4 w-4" /> Run manual scan
          </Button>
        }
      />

      {canScan && <ScanModal open={scanOpen} onClose={() => setScanOpen(false)} busy={isPending} brandName={brand.name} topics={topics} onStart={startScan} />}

      {/* The chain: Business, then the Intelligence report, then Trends. Scans are based on the report. */}
      {canScan && report ? (
        <Card className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
          <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <BrainCircuit className="h-4 w-4 text-primary" /> Based on your Intelligence report
            <span className="font-normal text-muted-foreground">from {format(new Date(report.createdAt), "MMM d, yyyy")}</span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {topics.map((t) => (
              <span key={t} className="badge !normal-case">
                {t}
              </span>
            ))}
          </div>
          <Link href="/intelligence" className="ml-auto text-xs font-semibold text-primary hover:underline">
            View report
          </Link>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <BrainCircuit className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>
              <p className="text-sm font-semibold text-foreground">{report ? "Run the Intelligence report again" : "Generate the Intelligence report first"}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {report
                  ? "Your latest report has no search topics. Run it again, then come back to scan trends."
                  : "Trend scans search for the topics in your Intelligence report, which is built from your Business details. Business, then Intelligence, then Trends."}
              </p>
            </div>
          </div>
          <Link href="/intelligence" className="btn-primary text-xs !px-4 !py-2">
            Go to Intelligence <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Card>
      )}

      {activeJobId && <JobProgress jobId={activeJobId} label="Scanning trend sources" />}

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setRange(opt.key)}
              aria-pressed={range === opt.key}
              className={clsx(
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                range === opt.key ? "border-primary bg-primary text-ctaText" : "border-border bg-fill-secondary text-foreground hover:bg-fill-primary",
              )}
            >
              {opt.label}
            </button>
          ))}
          {brands.length > 1 && (
            <>
              <label htmlFor="trends-brand" className="sr-only">
                Brand
              </label>
              <select id="trends-brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} className="input !min-h-[34px] !w-auto !py-1 text-xs">
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <span className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Clock className="h-3 w-3" /> {totalShown === null ? "Manual scans" : `${totalShown} signal${totalShown === 1 ? "" : "s"}`}
          </span>
        </div>
        {range === "custom" && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              From
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input !min-h-[34px] !w-auto !px-2 !py-1 text-xs" />
            </label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              To
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="input !min-h-[34px] !w-auto !px-2 !py-1 text-xs" />
            </label>
            {!from && <span className="text-xs text-muted-foreground">Pick a start date to see signals</span>}
          </div>
        )}
      </Card>

      {/* Latest scan: how it went (status, per-source results). */}
      {!isRangeView && latestRun && (
        <Card className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={RUN_STATUS_META[latestRun.status].tone}>{RUN_STATUS_META[latestRun.status].label}</Badge>
              <span className="text-xs text-muted-foreground">
                Scanned {format(new Date(latestRun.created_at), "MMM d, yyyy 'at' h:mm a")} ({formatDistanceToNow(new Date(latestRun.created_at), { addSuffix: true })})
              </span>
            </div>
          </div>
          {latestRun.search_topics?.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span>Searched for:</span>
              {latestRun.search_topics.map((t) => (
                <span key={t} className="badge !normal-case">
                  {t}
                </span>
              ))}
            </div>
          )}
          {latestRun.ai_summary && <p className="text-sm leading-relaxed text-muted-foreground">{latestRun.ai_summary}</p>}
          {latestRun.error_message && (
            <div role="alert" className="panel flex items-start gap-2 !bg-destructive/10 p-3 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{latestRun.error_message}</span>
            </div>
          )}
          {latestRun.sources_requested?.length > 0 && (
            <div className="space-y-2 pt-1">
              <p className="label">Source status</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {latestRun.sources_requested.map((src) => {
                  const st = latestRun.source_status?.[src];
                  const failed = st && st.ok === false;
                  const waiting = !st && (latestRun.status === "pending" || latestRun.status === "running");
                  return (
                    <div key={src} className={clsx("panel flex items-start gap-2 px-3 py-2 text-xs", failed ? "!bg-destructive/10 text-destructive" : "text-foreground")}>
                      {failed ? (
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : waiting ? (
                        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium">{src}</p>
                        {failed ? (
                          <p className="mt-0.5 break-words">{st.reason ?? "Could not read this source."}</p>
                        ) : (
                          <p className="text-muted-foreground">{waiting ? "Waiting" : typeof st?.items === "number" ? `${st.items} items` : "Read successfully"}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* What the trends are for. Once one is picked, the bar at the bottom takes over. */}
      {strongest.length > 0 && selected.size === 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="min-w-0 flex-1 basis-60">
            <h2 className="text-base font-semibold text-foreground">Next: Strategy</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Tick the trends you like below, or start with the strongest. They become a plan with posts and dates.</p>
          </div>
          <Button type="button" onClick={() => setSelected(new Map(strongest.map((s) => [s.id, { source: s.source, topic: s.topic }])))} className="text-xs !px-4 !py-2">
            <Target className="mr-1.5 h-4 w-4" /> Pick the strongest {strongest.length === 1 ? "one" : strongest.length}
          </Button>
        </Card>
      )}

      {/* The signals */}
      {needsStart ? null : !isRangeView && !latestDone ? (
        <EmptyState
          icon={<TrendingUp className="h-5 w-5" />}
          title={isScanning ? "Scanning sources and ranking signals…" : "No trend scan yet"}
          hint={isScanning ? undefined : "Click Run manual scan to run the first one."}
        />
      ) : (
        <SignalList
          query={mainQuery}
          businessName={brand.name}
          showDate={isRangeView}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          refreshKey={latestDone?.id}
          onLoaded={(total, first) => {
            setTotalShown(total);
            setStrongest(first.slice(0, 3));
          }}
          emptyTitle={isRangeView ? "No signals in this period" : "No signals from this scan"}
          emptyHint={isRangeView ? "Signals appear as scans run. Run a scan, or widen the range." : undefined}
        />
      )}

      {!isRangeView && history.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">History</h2>
          <div className="space-y-2">
            {history.map((r) => (
              <HistoryRow
                key={r.id}
                run={r}
                count={signalCountByRun[r.id] ?? 0}
                brandId={brandId}
                businessName={brand.name}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelect}
              />
            ))}
          </div>
        </section>
      )}

      {/* Appears the moment anything is picked and stays while filters change. */}
      {selected.size > 0 && (
        <div className="card fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 !rounded-full px-4 py-2.5 shadow-2xl">
          <span className="text-sm font-medium text-foreground">
            {selected.size} trend{selected.size === 1 ? "" : "s"} selected
          </span>
          <button type="button" onClick={() => setSelected(new Map())} className="btn-ghost !px-3 !py-1.5 text-xs">
            <X className="h-3.5 w-3.5" /> Clear
          </button>
          <Button type="button" onClick={() => router.push(`/strategy?signals=${[...selected.keys()].slice(0, 50).join(",")}`)} className="!py-1.5 text-xs">
            <Target className="mr-1.5 h-4 w-4" /> Generate Strategy <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
