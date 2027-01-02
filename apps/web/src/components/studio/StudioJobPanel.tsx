"use client";

import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, RefreshCw } from "lucide-react";
import { OWN_LOOK_ID, getStudioStyle, finishedDesign } from "@growth-os/shared";
import { DesignWords } from "./DesignWords";
import type { StudioJob } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { useToast } from "@/components/ui/Toast";
import { BackToPlan } from "@/components/journey/BackToPlan";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { generateStudioAction, startStudioBriefAction } from "@/app/(app)/studio/actions";
import type { SavedLook } from "./LookCard";
import { StudioBriefEditor } from "./StudioBriefEditor";
import { StudioResults } from "./StudioResults";

interface StudioJobPanelProps {
  studioJob: StudioJob;
  signedUrls: Record<string, string>;
  savedLooks: SavedLook[];
  canSaveLook: boolean;
  /** A job started in this visit that the page has not caught up with yet. */
  startedJobId: string | null;
  onStarted: (studioJobId: string, jobId: string) => void;
  /** A retry that makes a new studio job (the brief had failed): show that one instead. */
  onReplaced: (studioJobId: string, jobId: string) => void;
  /** Without the line of badges, where the page already says what this is. */
  bare?: boolean;
}

const lookName = (job: StudioJob, saved: SavedLook[]) =>
  job.style_id === OWN_LOOK_ID ? (job.look.text || job.reference_media_path ? "Your own look" : "Look chosen for you") : (getStudioStyle(job.style_id)?.label ?? saved.find((s) => s.key === job.style_id)?.label ?? "Saved look");

/** One studio post: its progress, then the brief to review, then the pictures. Used on the page and in the window. */
export function StudioJobPanel({ studioJob, signedUrls, savedLooks, canSaveLook, startedJobId, onStarted, onReplaced, bare }: StudioJobPanelProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const working = studioJob.status === "drafting" || studioJob.status === "generating";
  // what the row says is running wins over what was started on this screen earlier
  const liveJobId = working ? (studioJob.job_id ?? startedJobId) : startedJobId;
  const { finished } = useJob(liveJobId);
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (liveJobId && finished && refreshedFor.current !== liveJobId) {
      refreshedFor.current = liveJobId;
      router.refresh();
    }
  }, [liveJobId, finished, router]);

  const started = (jobId: string) => {
    onStarted(studioJob.id, jobId);
    router.refresh();
  };

  function retry() {
    startTransition(async () => {
      // With a brief already written only the pictures are retried; otherwise the brief is written again.
      if (studioJob.copy?.body || studioJob.image_prompt || studioJob.slides?.length) {
        const res = await generateStudioAction({ studioJobId: studioJob.id });
        if (!res.ok) notify(res.error.message, "error");
        else started(res.data.jobId);
        return;
      }
      const res = await startStudioBriefAction({
        brandId: studioJob.brand_id,
        topic: studioJob.topic,
        platform: studioJob.platform,
        also: studioJob.versions.map((v) => v.platform),
        styleId: studioJob.style_id,
        lookText: studioJob.look.text,
        referenceMediaPath: studioJob.reference_media_path ?? undefined,
        ...(studioJob.plan_post_id && { sourceKind: "strategy" as const, planPostId: studioJob.plan_post_id }),
        aspectRatio: studioJob.aspect_ratio,
        model: studioJob.model,
        postType: studioJob.post_type,
        variantCount: studioJob.post_type === "single" ? studioJob.variant_count : undefined,
        slideCount: studioJob.post_type === "carousel" ? (studioJob.slide_count ?? 5) : undefined,
      });
      if (!res.ok) notify(res.error.message, "error");
      else {
        onReplaced(res.data.studioJobId, res.data.jobId);
        router.refresh();
      }
    });
  }

  const busy = working || Boolean(liveJobId && !finished);
  const design = finishedDesign(studioJob.design);
  // Work on a post that is already made: it stays on the screen while the change is on its way.
  const changing = busy && ((studioJob.outputs ?? []).length > 0 || (studioJob.slides ?? []).some((s) => s.output));

  return (
    <div className="space-y-5">
      <div className={bare ? "hidden" : "flex flex-wrap items-center gap-2"}>
        <PlatformBadge platform={studioJob.platform} />
        {studioJob.versions.map((v) => (
          <PlatformBadge key={v.platform} platform={v.platform} />
        ))}
        <Badge tone="blue">{studioJob.aspect_ratio}</Badge>
        <Badge tone="orange">{lookName(studioJob, savedLooks)}</Badge>
        {studioJob.post_type === "carousel" && <Badge tone="grey">Carousel</Badge>}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{studioJob.topic}</span>
        <BackToPlan strategyId={studioJob.source_ref.strategy_id} />
      </div>

      {liveJobId && !finished && <JobProgress jobId={liveJobId} label={studioJob.status === "drafting" ? (changing ? "Changing the words" : "Writing the brief") : "Making pictures"} />}

      {studioJob.status === "failed" && !busy && (
        <div role="alert" className="panel flex flex-col justify-between gap-3 !bg-destructive/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{studioJob.error_message ?? "Something went wrong. Please try again."}</span>
          </div>
          <Button onClick={retry} loading={isPending} className="min-h-[40px] shrink-0">
            <RefreshCw className="mr-1.5 h-4 w-4" /> Try again
          </Button>
        </div>
      )}

      {studioJob.status === "draft_ready" && !busy && <StudioBriefEditor key={studioJob.updated_at} studioJob={studioJob} onSaved={() => router.refresh()} onPicturesStarted={started} />}

      {((studioJob.status === "done" && !busy) || changing) && <StudioResults studioJob={studioJob} signedUrls={signedUrls} canSaveLook={canSaveLook} onRedoStarted={started} onSaved={() => router.refresh()} changing={changing} />}

      {studioJob.status === "done" && !busy && design && <DesignWords key={studioJob.updated_at} studioJobId={studioJob.id} design={design} onStarted={started} />}
    </div>
  );
}
