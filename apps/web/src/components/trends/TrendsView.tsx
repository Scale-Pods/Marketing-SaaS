"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Coins,
  ExternalLink,
  Radar,
  TrendingUp,
} from "lucide-react";
import type { Brand, TrendRun, TrendSignal } from "@growth-os/db";
import { estimateTrendScanCredits } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { startTrendScanAction } from "@/app/research/actions";

const SOURCES = [
  "Reddit",
  "Instagram",
  "YouTube",
  "Google Search",
  "Google Trends",
] as const;

type TrendSource = (typeof SOURCES)[number];

interface TrendsViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  latestRunByBrand: Record<string, TrendRun>;
  signalsByRunId: Record<string, TrendSignal[]>;
}

const RUN_STATUS_META: Record<
  TrendRun["status"],
  { label: string; tone: BadgeTone }
> = {
  pending: { label: "Pending", tone: "grey" },
  running: { label: "Running", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  partial: { label: "Partial", tone: "orange" },
  failed: { label: "Failed", tone: "orange" },
};

const INPUT_CLASS =
  "min-h-[40px] rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function TrendsView({
  brands,
  defaultBrandId,
  latestRunByBrand,
  signalsByRunId,
}: TrendsViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [selectedSources, setSelectedSources] = useState<TrendSource[]>([]);
  const [counts, setCounts] = useState<Record<TrendSource, number>>({
    Reddit: 10,
    Instagram: 10,
    YouTube: 10,
    "Google Search": 10,
    "Google Trends": 10,
  });
  const [jobByBrand, setJobByBrand] = useState<Record<string, string>>({});

  const estimateLabel = selectedSources.length
    ? `About ${estimateTrendScanCredits(selectedSources, counts)} credits`
    : "Choose sources to see the cost";

  const latestRun = latestRunByBrand[selectedBrandId] ?? null;

  const activeJobId =
    jobByBrand[selectedBrandId] ??
    (latestRun &&
    (latestRun.status === "pending" || latestRun.status === "running")
      ? latestRun.job_id
      : null);

  const { finished } = useJob(activeJobId);
  const refreshedJobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (
      activeJobId &&
      finished &&
      !refreshedJobsRef.current.has(activeJobId)
    ) {
      refreshedJobsRef.current.add(activeJobId);
      router.refresh();
    }
  }, [activeJobId, finished, router]);

  const signals = useMemo(() => {
    if (!latestRun) return [];
    return signalsByRunId[latestRun.id] ?? [];
  }, [latestRun, signalsByRunId]);

  const groupedSignals = useMemo(() => {
    const groups = new Map<string, TrendSignal[]>();
    for (const sig of signals) {
      const list = groups.get(sig.source) ?? [];
      list.push(sig);
      groups.set(sig.source, list);
    }
    return Array.from(groups.entries());
  }, [signals]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<TrendingUp className="h-5 w-5" />}
        title="Create a brand first"
        hint="Trend scans belong to a brand. Add a brand in settings, then come back to scan trends."
      />
    );
  }

  function toggleSource(src: TrendSource) {
    setSelectedSources((prev) =>
      prev.includes(src) ? prev.filter((s) => s !== src) : [...prev, src],
    );
  }

  function updateCount(src: TrendSource, raw: number) {
    const clamped = Number.isFinite(raw)
      ? Math.min(50, Math.max(1, Math.round(raw)))
      : 10;
    setCounts((prev) => ({ ...prev, [src]: clamped }));
  }

  function handleScan(e: React.FormEvent) {
    e.preventDefault();
    if (selectedSources.length === 0) {
      notify("Select at least one source to scan.", "error");
      return;
    }

    const payloadCounts: Partial<Record<TrendSource, number>> = {};
    for (const src of selectedSources) {
      payloadCounts[src] = counts[src];
    }

    startTransition(async () => {
      const res = await startTrendScanAction({
        brandId: selectedBrandId,
        sources: selectedSources,
        counts: payloadCounts,
      });

      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }

      setJobByBrand((prev) => ({
        ...prev,
        [selectedBrandId]: res.data.jobId,
      }));
      notify("Scanning trends…", "success");
      router.refresh();
    });
  }

  const isScanning =
    isPending ||
    latestRun?.status === "pending" ||
    latestRun?.status === "running";

  return (
    <div className="space-y-6">
      <Card className="space-y-5 p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="w-full space-y-1.5 sm:max-w-xs">
            <label
              htmlFor="trends-brand"
              className="text-xs font-semibold text-foreground"
            >
              Brand
            </label>
            <select
              id="trends-brand"
              value={selectedBrandId}
              onChange={(e) => setSelectedBrandId(e.target.value)}
              className={`w-full ${INPUT_CLASS}`}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">
            <Coins className="h-3.5 w-3.5" />
            {estimateLabel}
          </span>
        </div>

        <form onSubmit={handleScan} className="space-y-4">
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-foreground">
              Sources and items per source (1–50)
            </span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {SOURCES.map((src) => {
                const checked = selectedSources.includes(src);
                return (
                  <div
                    key={src}
                    className={`flex min-h-[48px] items-center justify-between gap-3 rounded-xl border px-3 py-2 transition-colors ${
                      checked
                        ? "border-primary bg-primary/10"
                        : "border-border bg-background"
                    }`}
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSource(src)}
                        className="h-4 w-4 accent-primary"
                      />
                      <span>{src}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <label
                        htmlFor={`count-${src}`}
                        className="sr-only"
                      >
                        Items for {src}
                      </label>
                      <input
                        id={`count-${src}`}
                        type="number"
                        min={1}
                        max={50}
                        disabled={!checked}
                        value={counts[src]}
                        onChange={(e) => updateCount(src, Number(e.target.value))}
                        className="min-h-[36px] w-16 rounded-lg border border-border bg-background px-2 py-1 text-center text-xs text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border/60 pt-3">
            <Button
              type="submit"
              loading={isPending}
              disabled={isScanning}
              className="min-h-[40px]"
            >
              <Radar className="mr-1.5 h-4 w-4" />
              {selectedSources.length ? `Scan trends (${estimateLabel})` : "Scan trends"}
            </Button>
          </div>
        </form>
      </Card>

      {activeJobId && (
        <JobProgress jobId={activeJobId} label="Scanning trend sources" />
      )}

      {!latestRun ? (
        <EmptyState
          icon={<TrendingUp className="h-5 w-5" />}
          title="No trend scans yet for this brand"
          hint="Tick the sources above and click Scan trends to discover trending topics and scored signals."
        />
      ) : (
        <div className="space-y-5">
          <Card className="space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={RUN_STATUS_META[latestRun.status].tone}>
                  {RUN_STATUS_META[latestRun.status].label}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  Scanned{" "}
                  {format(
                    new Date(latestRun.created_at),
                    "MMM d, yyyy 'at' h:mm a",
                  )}{" "}
                  ({formatDistanceToNow(new Date(latestRun.created_at), { addSuffix: true })})
                </span>
              </div>
              <span className="text-xs font-medium text-foreground">
                {signals.length} {signals.length === 1 ? "signal" : "signals"}
              </span>
            </div>

            {latestRun.ai_summary && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {latestRun.ai_summary}
              </p>
            )}

            {latestRun.error_message && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>{latestRun.error_message}</span>
              </div>
            )}

            {latestRun.sources_requested?.length > 0 && (
              <div className="space-y-2 border-t border-border/50 pt-3">
                <p className="text-xs font-semibold text-foreground">
                  Source status
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {latestRun.sources_requested.map((src) => {
                    const st = latestRun.source_status?.[src];
                    const failed = st && st.ok === false;
                    // No result yet: say so, and show no tick.
                    const waiting = !st && (latestRun.status === "pending" || latestRun.status === "running");
                    return (
                      <div
                        key={src}
                        className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                          failed
                            ? "border-destructive/40 bg-destructive/10 text-destructive"
                            : "border-border/60 bg-fill-tertiary text-foreground"
                        }`}
                      >
                        {failed ? (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                        ) : waiting ? (
                          <Clock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                        ) : (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold">{src}</p>
                          {failed ? (
                            <p className="mt-0.5 break-words">
                              {st.reason ?? "Could not read this source."}
                            </p>
                          ) : (
                            <p className="text-muted-foreground">
                              {waiting ? "Waiting" : typeof st?.items === "number" ? `${st.items} items` : "Read successfully"}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>

          {groupedSignals.length === 0 ? (
            <EmptyState
              icon={<TrendingUp className="h-5 w-5" />}
              title="No signals returned in the latest scan"
              hint="Try selecting different sources or increasing the item count per source."
            />
          ) : (
            <div className="space-y-5">
              {groupedSignals.map(([source, items]) => (
                <section key={source} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-foreground">
                      {source}
                    </h2>
                    <Badge tone="grey">{items.length}</Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {items.map((sig) => (
                      <Card
                        key={sig.id}
                        className="flex flex-col justify-between gap-3 p-4"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-semibold text-foreground">
                              {sig.topic}
                            </h3>
                            <Badge
                              tone={
                                sig.relevance_score >= 75
                                  ? "green"
                                  : sig.relevance_score >= 50
                                    ? "blue"
                                    : "grey"
                              }
                              className="flex-shrink-0"
                            >
                              {sig.relevance_score}%
                            </Badge>
                          </div>

                          {sig.relevance_reason && (
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {sig.relevance_reason}
                            </p>
                          )}
                        </div>

                        {sig.url && (
                          <div className="border-t border-border/50 pt-2.5">
                            <a
                              href={sig.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[32px] items-center gap-1.5 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                            >
                              <span>Open source</span>
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        )}
                      </Card>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

