"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { DEFAULT_AI_CHOICE, aiModelName, creditsText, type AiChoiceId, type AiOption } from "@growth-os/shared";
import {
  AlertCircle,
  BrainCircuit,
  Calendar,
  Coins,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import type {
  Brand,
  IntelligenceReport,
  IntelligenceSectionKey,
} from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { AiPicker, aiPriceText } from "@/components/ai/AiPicker";
import { LocalTime } from "@/components/ui/LocalTime";
import { NextUp } from "@/components/journey/NextUp";
import { JobProgress } from "@/components/JobProgress";
import { Markdown } from "@/components/ui/Markdown";
import { useJob } from "@/lib/use-job";
import { startIntelligenceAction } from "@/app/research/actions";

interface IntelligenceViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  reports: IntelligenceReport[];
  /** Per brand: which AI can write a report and for how much, and which profile pages it will read. */
  plans: Record<string, { ai: AiOption[]; reads: string[]; missing: string[] }>;
}

/** "summary" is the report's executive summary, stored apart from the sections. */
type TabKey = IntelligenceSectionKey | "summary";

const SECTIONS: { key: TabKey; label: string }[] = [
  { key: "summary", label: "Summary" },
  { key: "website", label: "Website" },
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "youtube", label: "YouTube" },
  { key: "twitter", label: "X" },
  { key: "competitors", label: "Competitors" },
  { key: "seo", label: "SEO" },
  { key: "audience", label: "Audience" },
];

const STATUS_META: Record<
  IntelligenceReport["status"],
  { label: string; tone: BadgeTone }
> = {
  pending: { label: "Pending", tone: "grey" },
  processing: { label: "Processing", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

export function IntelligenceView({
  brands,
  defaultBrandId,
  reports,
  plans,
}: IntelligenceViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [activeSection, setActiveSection] = useState<TabKey>("summary");
  const [jobByBrand, setJobByBrand] = useState<Record<string, string>>({});
  const [ai, setAi] = useState<AiChoiceId>(DEFAULT_AI_CHOICE);
  const plan = plans[selectedBrandId] ?? { ai: [], reads: [], missing: [] };
  const picked = plan.ai.find((o) => o.id === ai) ?? plan.ai[0];
  const estimateLabel = picked ? aiPriceText(picked) : "";

  const latestReport = useMemo(() => {
    return reports.find((r) => r.brand_id === selectedBrandId) ?? null;
  }, [reports, selectedBrandId]);

  const activeJobId =
    jobByBrand[selectedBrandId] ??
    (latestReport &&
    (latestReport.status === "pending" || latestReport.status === "processing")
      ? latestReport.job_id
      : null);

  const { finished } = useJob(activeJobId);
  const refreshedForJobRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      activeJobId &&
      finished &&
      refreshedForJobRef.current !== activeJobId
    ) {
      refreshedForJobRef.current = activeJobId;
      router.refresh();
    }
  }, [activeJobId, finished, router]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<BrainCircuit className="h-5 w-5" />}
        title="Create a brand first"
        hint="Business intelligence reports analyse a specific brand. Add a brand in settings, then come back to generate a report."
      />
    );
  }

  function handleGenerate() {
    if (!selectedBrandId) return;
    startTransition(async () => {
      const res = await startIntelligenceAction({ brandId: selectedBrandId, ai: picked?.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setJobByBrand((prev) => ({
        ...prev,
        [selectedBrandId]: res.data.jobId,
      }));
      notify("Generating intelligence report…", "success");
      router.refresh();
    });
  }

  const isGenerating =
    isPending ||
    latestReport?.status === "pending" ||
    latestReport?.status === "processing";

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="w-full space-y-1.5 sm:max-w-xs">
          <label
            htmlFor="intelligence-brand"
            className="text-xs font-semibold text-foreground"
          >
            Brand
          </label>
          <select
            id="intelligence-brand"
            value={selectedBrandId}
            onChange={(e) => setSelectedBrandId(e.target.value)}
            className="input w-full"
          >
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <AiPicker options={plan.ai} value={picked?.id ?? ai} onChange={setAi} disabled={isGenerating} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="panel inline-flex items-center gap-1.5 !rounded-full !px-3 !py-1.5 text-xs font-medium text-primary">
            <Coins className="h-3.5 w-3.5" />
            {estimateLabel}
          </span>

          <Button
            onClick={handleGenerate}
            loading={isPending}
            disabled={isGenerating}
            className="min-h-[40px]"
          >
            <Sparkles className="mr-1.5 h-4 w-4" />
            {latestReport ? "Regenerate report" : "Generate report"}
          </Button>
        </div>
      </Card>

      <p className="text-xs text-muted-foreground">
        {plan.reads.length ? `Reads your website and these pages: ${plan.reads.join(", ")}.` : "Reads your website."}
        {plan.missing.length ? (
          <>
            {" "}
            No usable link yet for {plan.missing.join(", ")}.{" "}
            <Link href="/clients" className="text-primary underline underline-offset-2">
              Add it on the Business page
            </Link>
            .
          </>
        ) : null}
      </p>

      {activeJobId && (
        <JobProgress
          jobId={activeJobId}
          label="Brand intelligence report"
          onRetry={handleGenerate}
        />
      )}

      {!latestReport ? (
        <EmptyState
          icon={<BrainCircuit className="h-5 w-5" />}
          title="No intelligence report yet"
          hint={`Generate a research report on your website, social pages, competitors, SEO and audience, with a summary and next actions.`}
          action={
            <Button
              onClick={handleGenerate}
              loading={isPending}
              className="min-h-[40px]"
            >
              Generate report (about {creditsText(picked?.about ?? 0)})
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge tone={STATUS_META[latestReport.status].tone}>
                {STATUS_META[latestReport.status].label}
              </Badge>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Calendar className="h-3.5 w-3.5" />
                <span>
                  Created{" "}
                  <LocalTime at={latestReport.created_at} as="MMM d, yyyy 'at' h:mm a" />{" "}
                  <span suppressHydrationWarning>({formatDistanceToNow(new Date(latestReport.created_at), { addSuffix: true })})</span>
                </span>
              </span>
              {aiModelName(latestReport.ai_model) && <span className="text-xs text-muted-foreground">Written by {aiModelName(latestReport.ai_model)}</span>}
            </div>

            {latestReport.status === "failed" && (
              <Button
                variant="ghost"
                onClick={handleGenerate}
                loading={isPending}
                className="min-h-[40px]"
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Try again
              </Button>
            )}
          </Card>

          {latestReport.status === "failed" && (
            <div
              role="alert"
              className="flex flex-col justify-between gap-3 panel !bg-destructive/10 p-4 sm:flex-row sm:items-center"
            >
              <div className="flex items-start gap-2.5 text-sm text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <div>
                  <p className="font-semibold">Report generation failed</p>
                  <p className="mt-0.5 text-xs">
                    {latestReport.error_message ??
                      "Something went wrong while building this report."}
                  </p>
                </div>
              </div>
              <Button
                onClick={handleGenerate}
                loading={isPending}
                className="min-h-[40px] flex-shrink-0"
              >
                Try again
              </Button>
            </div>
          )}

          {latestReport.status === "completed" && (
            <div className="space-y-4">
              <div
                className="flex flex-wrap gap-2"
                role="tablist"
                aria-label="Intelligence report sections"
              >
                {SECTIONS.map((sec) => {
                  const active = activeSection === sec.key;
                  return (
                    <button
                      key={sec.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveSection(sec.key)}
                      className={`min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        active
                          ? "bg-primary text-ctaText"
                          : "panel text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {sec.label}
                    </button>
                  );
                })}
              </div>

              <Card className="space-y-3 p-5" role="tabpanel">
                <h2 className="text-base font-semibold text-foreground">
                  {SECTIONS.find((s) => s.key === activeSection)?.label}
                </h2>
                <Markdown
                  text={(activeSection === "summary" ? latestReport.full_report : latestReport.sections?.[activeSection]) ?? ""}
                  empty={activeSection === "youtube" || activeSection === "twitter" ? "This report was made before this section existed. Regenerate it to get this analysis." : undefined}
                />
              </Card>

              {/* The next link in the chain: Business, then this report, then Trends, Trend Alerts and Strategy. */}
              <NextUp title="Next: Trends" text="Trend scans search for these topics, taken from this report. Trend Alerts and Strategy build on them too." label="Go to Trends" href="/trends">
                {latestReport.search_topics?.length ? (
                  <div className="flex flex-wrap gap-1.5" aria-label="Search topics">
                    {latestReport.search_topics.map((t) => (
                      <span key={t} className="badge !normal-case">
                        {t}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">This report has no search topics. Regenerate it to create them.</p>
                )}
              </NextUp>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

