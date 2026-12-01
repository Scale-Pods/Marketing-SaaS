"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  Plus,
  Sparkles,
  Target,
} from "lucide-react";
import type {
  Brand,
  CompetitorCandidate,
  Strategy,
  StrategyScope,
  TrendSignal,
} from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import {
  approveStrategyAction,
  regenerateStrategySectionAction,
  startStrategyAction,
} from "@/app/research/actions";
import {
  StrategySectionViewer,
  type AllStrategySection,
} from "./StrategySectionViewer";
import { CompetitorSuggestions } from "./CompetitorSuggestions";

interface StrategyViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  strategies: Strategy[];
  latestSignalsByBrand: Record<string, TrendSignal[]>;
  competitorCandidates: CompetitorCandidate[];
}

const STATUS_META: Record<
  Strategy["status"],
  { label: string; tone: BadgeTone }
> = {
  processing: { label: "Processing", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  approved: { label: "Approved", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

function localCalendarDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function StrategyView({
  brands,
  defaultBrandId,
  strategies,
  latestSignalsByBrand,
  competitorCandidates,
}: StrategyViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [showNewForm, setShowNewForm] = useState(false);

  // New strategy form state
  const [scope, setScope] = useState<StrategyScope>("week");
  const [platform, setPlatform] = useState("");
  const [contentType, setContentType] = useState("");
  const [selectedSignalIds, setSelectedSignalIds] = useState<string[]>([]);
  const [estimateLabel, setEstimateLabel] = useState("About 12 credits");

  // Selection & job state
  const [selectedStrategyId, setSelectedStrategyId] = useState<string | null>(
    null,
  );
  const [activeSection, setActiveSection] =
    useState<AllStrategySection>("campaign_planning");
  const [strategyJobByBrand, setStrategyJobByBrand] = useState<
    Record<string, string>
  >({});
  const [sectionJobByStrategy, setSectionJobByStrategy] = useState<
    Record<string, string>
  >({});

  const brandStrategies = useMemo(
    () => strategies.filter((s) => s.brand_id === selectedBrandId),
    [strategies, selectedBrandId],
  );

  const activeStrategy = useMemo(() => {
    if (selectedStrategyId) {
      const found = brandStrategies.find((s) => s.id === selectedStrategyId);
      if (found) return found;
    }
    return (
      brandStrategies.find((s) => s.status === "approved") ??
      brandStrategies[0] ??
      null
    );
  }, [brandStrategies, selectedStrategyId]);

  const brandSignals = useMemo(
    () => latestSignalsByBrand[selectedBrandId] ?? [],
    [latestSignalsByBrand, selectedBrandId],
  );

  const brandCandidates = useMemo(
    () => competitorCandidates.filter((c) => c.brand_id === selectedBrandId),
    [competitorCandidates, selectedBrandId],
  );

  const activeJobId =
    strategyJobByBrand[selectedBrandId] ??
    (activeStrategy?.status === "processing" ? activeStrategy.job_id : null);

  const regenJobId = activeStrategy
    ? sectionJobByStrategy[activeStrategy.id] ?? null
    : null;

  const { finished: mainFinished } = useJob(activeJobId);
  const { finished: regenFinished } = useJob(regenJobId);
  const refreshedJobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (activeJobId && mainFinished && !refreshedJobsRef.current.has(activeJobId)) {
      refreshedJobsRef.current.add(activeJobId);
      router.refresh();
    }
  }, [activeJobId, mainFinished, router]);

  useEffect(() => {
    if (regenJobId && regenFinished && !refreshedJobsRef.current.has(regenJobId)) {
      refreshedJobsRef.current.add(regenJobId);
      router.refresh();
    }
  }, [regenJobId, regenFinished, router]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Target className="h-5 w-5" />}
        title="Create a brand first"
        hint="Marketing strategies belong to a brand. Add a brand in settings, then come back to generate a strategy."
      />
    );
  }

  function toggleSignal(id: string) {
    setSelectedSignalIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function handleGenerateStrategy(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await startStrategyAction({
        brandId: selectedBrandId,
        scope,
        platform: platform.trim() || undefined,
        contentType: contentType.trim() || undefined,
        signalIds: selectedSignalIds.length > 0 ? selectedSignalIds : undefined,
        today: localCalendarDate(),
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      if (typeof res.data.estimatedCredits === "number") {
        setEstimateLabel(`About ${res.data.estimatedCredits} credits`);
      }
      setStrategyJobByBrand((prev) => ({
        ...prev,
        [selectedBrandId]: res.data.jobId,
      }));
      setSelectedStrategyId(res.data.rowId);
      setShowNewForm(false);
      notify("Generating strategy…", "success");
      router.refresh();
    });
  }

  function handleRegenerateSection(section: AllStrategySection) {
    if (!activeStrategy) return;
    startTransition(async () => {
      const res = await regenerateStrategySectionAction({
        strategyId: activeStrategy.id,
        section,
        today: localCalendarDate(),
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setSectionJobByStrategy((prev) => ({
        ...prev,
        [activeStrategy.id]: res.data.jobId,
      }));
      notify("Regenerating section…", "success");
      router.refresh();
    });
  }

  function handleApprove() {
    if (!activeStrategy) return;
    startTransition(async () => {
      const res = await approveStrategyAction({
        strategyId: activeStrategy.id,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Strategy approved", "success");
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <Card className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-end sm:p-5">
        <div className="flex flex-1 flex-wrap gap-4">
          <div className="w-full space-y-1.5 sm:max-w-xs">
            <label
              htmlFor="strategy-brand"
              className="text-xs font-semibold text-foreground"
            >
              Brand
            </label>
            <select
              id="strategy-brand"
              value={selectedBrandId}
              onChange={(e) => {
                setSelectedBrandId(e.target.value);
                setSelectedStrategyId(null);
                setSelectedSignalIds([]);
              }}
              className={INPUT_CLASS}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          {brandStrategies.length > 1 && (
            <div className="w-full space-y-1.5 sm:max-w-xs">
              <label
                htmlFor="strategy-history"
                className="text-xs font-semibold text-foreground"
              >
                Strategy version
              </label>
              <select
                id="strategy-history"
                value={activeStrategy?.id ?? ""}
                onChange={(e) => setSelectedStrategyId(e.target.value)}
                className={INPUT_CLASS}
              >
                {brandStrategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.scope.toUpperCase()} —{" "}
                    {format(new Date(s.created_at), "MMM d, yyyy")} (
                    {STATUS_META[s.status].label})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <Button
          onClick={() => setShowNewForm((v) => !v)}
          className="min-h-[40px]"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {showNewForm ? "Hide form" : "New strategy"}
        </Button>
      </Card>

      {(showNewForm || brandStrategies.length === 0) && (
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                New marketing strategy
              </h2>
              <p className="text-xs text-muted-foreground">
                Choose a planning window, optional channel focus, and trend signals to include.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <Coins className="h-3.5 w-3.5" />
              {estimateLabel}
            </span>
          </div>

          <form onSubmit={handleGenerateStrategy} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="strategy-scope"
                  className="text-xs font-semibold text-foreground"
                >
                  Scope
                </label>
                <select
                  id="strategy-scope"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as StrategyScope)}
                  className={INPUT_CLASS}
                >
                  <option value="day">Day</option>
                  <option value="week">Week</option>
                  <option value="month">Month</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="strategy-platform"
                  className="text-xs font-semibold text-foreground"
                >
                  Platform (optional)
                </label>
                <select
                  id="strategy-platform"
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="">All platforms</option>
                  <option value="instagram">Instagram</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="facebook">Facebook</option>
                  <option value="x">X</option>
                  <option value="youtube">YouTube</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="strategy-content-type"
                  className="text-xs font-semibold text-foreground"
                >
                  Content type (optional)
                </label>
                <input
                  id="strategy-content-type"
                  type="text"
                  maxLength={40}
                  value={contentType}
                  onChange={(e) => setContentType(e.target.value)}
                  placeholder="e.g. Carousel, Short video"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  Trend signals from latest scan (optional)
                </span>
                {selectedSignalIds.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    {selectedSignalIds.length} selected
                  </span>
                )}
              </div>

              {brandSignals.length === 0 ? (
                <p className="rounded-xl border border-border/60 bg-fill-tertiary px-3 py-2.5 text-xs text-muted-foreground">
                  No trend signals from a recent scan yet. Run a scan on the Trends page to include live signals here.
                </p>
              ) : (
                <div className="grid max-h-52 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {brandSignals.map((sig) => {
                    const checked = selectedSignalIds.includes(sig.id);
                    return (
                      <label
                        key={sig.id}
                        className={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-xs transition-colors ${
                          checked
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border bg-background text-foreground hover:bg-fill-tertiary"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSignal(sig.id)}
                          className="mt-0.5 h-4 w-4 accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{sig.topic}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {sig.source} · {sig.relevance_score}% match
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border/60 pt-3">
              <Button
                type="submit"
                loading={isPending}
                className="min-h-[40px]"
              >
                <Sparkles className="mr-1.5 h-4 w-4" />
                Generate strategy ({estimateLabel})
              </Button>
            </div>
          </form>
        </Card>
      )}

      {activeJobId && (
        <JobProgress
          jobId={activeJobId}
          label="Generating marketing strategy"
        />
      )}

      {!activeStrategy ? (
        <EmptyState
          icon={<Target className="h-5 w-5" />}
          title="No strategy generated yet"
          hint="Use the New strategy form above to build a 7-section plan and content calendar for this brand."
        />
      ) : (
        <div className="space-y-4">
          <Card className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATUS_META[activeStrategy.status].tone}>
                  {STATUS_META[activeStrategy.status].label}
                </Badge>
                <Badge tone="grey" className="capitalize">
                  {activeStrategy.scope} plan
                </Badge>
                {activeStrategy.platform && (
                  <Badge tone="blue" className="capitalize">
                    {activeStrategy.platform}
                  </Badge>
                )}
                <span className="text-xs text-muted-foreground">
                  Created {format(new Date(activeStrategy.created_at), "MMM d, yyyy")}
                </span>
              </div>
              {activeStrategy.ai_summary && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {activeStrategy.ai_summary}
                </p>
              )}
            </div>

            {activeStrategy.status === "completed" && (
              <div className="flex flex-col items-start gap-1 sm:items-end">
                <Button
                  onClick={handleApprove}
                  loading={isPending}
                  className="min-h-[40px]"
                >
                  <CheckCircle2 className="mr-1.5 h-4 w-4" />
                  Approve strategy
                </Button>
                <p className="text-[11px] text-muted-foreground">
                  Only one strategy per brand stays approved; approving replaces the previous one.
                </p>
              </div>
            )}

            {activeStrategy.status === "approved" && (
              <p className="text-xs font-medium text-primary">
                Active approved strategy for this brand
              </p>
            )}
          </Card>

          {activeStrategy.status === "failed" && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <div>
                <p className="font-semibold">Strategy generation failed</p>
                <p className="mt-0.5 text-xs">
                  {activeStrategy.error_detail ??
                    "Something went wrong while generating this strategy."}
                </p>
              </div>
            </div>
          )}

          {(activeStrategy.status === "completed" ||
            activeStrategy.status === "approved") && (
            <StrategySectionViewer
              strategy={activeStrategy}
              activeSection={activeSection}
              onSelectSection={setActiveSection}
              onRegenerateSection={handleRegenerateSection}
              regeneratingJobId={regenJobId}
              busy={isPending}
            />
          )}
        </div>
      )}

      <CompetitorSuggestions
        candidates={brandCandidates}
        onUpdated={() => router.refresh()}
      />
    </div>
  );
}

