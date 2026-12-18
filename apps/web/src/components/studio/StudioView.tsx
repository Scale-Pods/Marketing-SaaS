"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Plus, RefreshCw, Wand2 } from "lucide-react";
import type { ModelInfo } from "@growth-os/ai";
import type {
  Brand,
  Strategy,
  StudioJob,
  TrendSignal,
} from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import {
  generateStudioAction,
  startStudioBriefAction,
} from "@/app/studio/actions";
import { StudioSetupForm } from "./StudioSetupForm";
import { StudioBriefEditor } from "./StudioBriefEditor";
import { StudioResults } from "./StudioResults";
import { StudioHistory } from "./StudioHistory";

interface StudioViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  initialJobId?: string | null;
  /** A trend chosen on the Trends screen: opens the form in "trend" mode with it selected. */
  initialSignalId?: string | null;
  initialSignalBrandId?: string | null;
  /** A planned post picked on the Strategy screen. */
  initialPlanned?: { strategyId: string; index: number; brandId: string } | null;
  studioJobs: StudioJob[];
  signalsByBrand: Record<string, TrendSignal[]>;
  strategiesByBrand: Record<string, Strategy[]>;
  signedUrls: Record<string, string>;
  models: ModelInfo[];
  defaultModel: string;
}

export function StudioView({
  brands,
  defaultBrandId,
  initialJobId,
  initialSignalId,
  initialSignalBrandId,
  initialPlanned,
  studioJobs,
  signalsByBrand,
  strategiesByBrand,
  signedUrls,
  models,
  defaultModel,
}: StudioViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const initialJob = initialJobId
    ? studioJobs.find((j) => j.id === initialJobId) ?? null
    : null;

  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    initialJob?.brand_id ?? initialPlanned?.brandId ?? initialSignalBrandId ?? defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [selectedStudioJobId, setSelectedStudioJobId] = useState<string | null>(
    initialJob?.id ?? null,
  );
  const [activeJobByStudioId, setActiveJobByStudioId] = useState<
    Record<string, string>
  >({});

  const brandJobs = useMemo(
    () =>
      studioJobs
        .filter((j) => j.brand_id === selectedBrandId)
        .slice(0, 20),
    [studioJobs, selectedBrandId],
  );

  const activeStudioJob = useMemo(() => {
    if (!selectedStudioJobId) return null;
    return brandJobs.find((j) => j.id === selectedStudioJobId) ?? null;
  }, [brandJobs, selectedStudioJobId]);

  const liveJobId = activeStudioJob
    ? activeJobByStudioId[activeStudioJob.id] ??
      (activeStudioJob.status === "drafting" ||
      activeStudioJob.status === "generating"
        ? activeStudioJob.job_id
        : null)
    : null;

  const { finished } = useJob(liveJobId);
  const refreshedJobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (liveJobId && finished && !refreshedJobsRef.current.has(liveJobId)) {
      refreshedJobsRef.current.add(liveJobId);
      router.refresh();
    }
  }, [liveJobId, finished, router]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Wand2 className="h-5 w-5" />}
        title="Create a brand first"
        hint="AI Studio uses your brand voice and kit. Add a brand in settings, then come back to create posts."
      />
    );
  }

  const isWorking =
    activeStudioJob?.status === "drafting" ||
    activeStudioJob?.status === "generating";

  function handleRetryFailed(job: StudioJob) {
    startTransition(async () => {
      // If a brief already exists, retry making pictures; otherwise rewrite the brief.
      const hasBrief = Boolean(job.copy?.body || job.image_prompt || job.slides?.length);
      if (hasBrief) {
        const res = await generateStudioAction({ studioJobId: job.id });
        if (!res.ok) {
          notify(res.error.message, "error");
          return;
        }
        setActiveJobByStudioId((prev) => ({ ...prev, [job.id]: res.data.jobId }));
        notify("Retrying pictures…", "success");
        router.refresh();
      } else {
        const res = await startStudioBriefAction({
          brandId: job.brand_id,
          topic: job.topic,
          platform: job.platform,
          styleId: job.style_id,
          aspectRatio: job.aspect_ratio,
          model: job.model,
          postType: job.post_type,
          variantCount: job.post_type === "single" ? job.variant_count : undefined,
          slideCount:
            job.post_type === "carousel" ? job.slide_count ?? 5 : undefined,
        });
        if (!res.ok) {
          notify(res.error.message, "error");
          return;
        }
        setSelectedStudioJobId(res.data.studioJobId);
        setActiveJobByStudioId((prev) => ({
          ...prev,
          [res.data.studioJobId]: res.data.jobId,
        }));
        notify("Retrying brief…", "success");
        router.refresh();
      }
    });
  }

  const activeStep =
    !activeStudioJob || activeStudioJob.status === "drafting"
      ? 1
      : activeStudioJob.status === "draft_ready" ||
          activeStudioJob.status === "generating"
        ? 2
        : 3;

  const steps = [
    { num: 1, label: "Set up" },
    { num: 2, label: "Review brief" },
    { num: 3, label: "Results" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 card p-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4" aria-label="Studio workflow steps">
          {steps.map((s) => {
            const current = activeStep === s.num;
            const done = activeStep > s.num;
            return (
              <div key={s.num} className="flex items-center gap-2 text-xs sm:text-sm">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-colors ${
                    current
                      ? "bg-primary text-ctaText shadow-sm"
                      : done
                        ? "bg-primary/15 text-primary ring-1 ring-primary/40"
                        : "panel !p-0 text-muted-foreground"
                  }`}
                >
                  {s.num}
                </span>
                <span
                  className={
                    current
                      ? "font-semibold text-foreground"
                      : done
                        ? "font-medium text-primary"
                        : "text-muted-foreground"
                  }
                >
                  {s.label}
                </span>
              </div>
            );
          })}
        </div>

        {activeStudioJob && (
          <Button
            variant="ghost"
            onClick={() => setSelectedStudioJobId(null)}
            className="min-h-[40px]"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            New studio post
          </Button>
        )}
      </div>

      {!activeStudioJob && (
        <StudioSetupForm
          brands={brands}
          selectedBrandId={selectedBrandId}
          onBrandChange={(id) => {
            setSelectedBrandId(id);
            setSelectedStudioJobId(null);
          }}
          signals={signalsByBrand[selectedBrandId] ?? []}
          initialSignalId={initialSignalId ?? null}
          initialPlanned={initialPlanned ?? null}
          strategies={strategiesByBrand[selectedBrandId] ?? []}
          models={models}
          defaultModel={defaultModel}
          onBriefStarted={(studioJobId, jobId) => {
            setSelectedStudioJobId(studioJobId);
            setActiveJobByStudioId((prev) => ({ ...prev, [studioJobId]: jobId }));
            router.refresh();
          }}
        />
      )}

      {liveJobId && (
        <JobProgress
          jobId={liveJobId}
          label={
            activeStudioJob?.status === "drafting"
              ? "Writing brief"
              : "Making pictures"
          }
        />
      )}

      {activeStudioJob?.status === "failed" && (
        <div
          role="alert"
          className="flex flex-col justify-between gap-3 panel !bg-destructive/10 p-4 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div>
              <p className="font-semibold">Studio job failed</p>
              <p className="mt-0.5 text-xs">
                {activeStudioJob.error_message ??
                  "Something went wrong. Please try again."}
              </p>
            </div>
          </div>

          <Button
            onClick={() => handleRetryFailed(activeStudioJob)}
            loading={isPending}
            className="min-h-[40px] flex-shrink-0"
          >
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Try again
          </Button>
        </div>
      )}

      {activeStudioJob?.status === "draft_ready" && (
        <StudioBriefEditor
          studioJob={activeStudioJob}
          disabled={isWorking}
          onSaved={() => router.refresh()}
          onPicturesStarted={(jobId) => {
            setActiveJobByStudioId((prev) => ({
              ...prev,
              [activeStudioJob.id]: jobId,
            }));
            router.refresh();
          }}
        />
      )}

      {activeStudioJob?.status === "done" && (
        <StudioResults
          studioJob={activeStudioJob}
          signedUrls={signedUrls}
          disabled={isWorking}
          onRedoStarted={(jobId) => {
            setActiveJobByStudioId((prev) => ({
              ...prev,
              [activeStudioJob.id]: jobId,
            }));
            router.refresh();
          }}
          onSavedToContent={() => router.refresh()}
        />
      )}

      <StudioHistory
        jobs={brandJobs}
        selectedId={activeStudioJob?.id ?? null}
        signedUrls={signedUrls}
        onSelect={(job) => {
          setSelectedBrandId(job.brand_id);
          setSelectedStudioJobId(job.id);
        }}
      />
    </div>
  );
}
