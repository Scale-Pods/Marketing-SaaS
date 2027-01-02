"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, FileText, RefreshCw } from "lucide-react";
import { CREATE_FORMAT_LABEL, CREATE_STEP_LABEL, isVideoFormat, makingSteps, type CreateFormat } from "@growth-os/shared";
import type { CarouselJob, CreateDraft, StudioJob, VideoJob } from "@growth-os/db";
import { makeIdeaAction, newIdeasAction, stopMakingAction } from "@/app/(app)/create/actions";
import { CarouselRenderPanel } from "@/components/carousel/CarouselRenderPanel";
import { BackToPlan } from "@/components/journey/BackToPlan";
import { JobProgress } from "@/components/JobProgress";
import type { SavedLook } from "@/components/studio/LookCard";
import { StudioJobPanel } from "@/components/studio/StudioJobPanel";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { useToast } from "@/components/ui/Toast";
import { AgentTurn, UserBubble, type Turn } from "./Bubbles";
import { createClient } from "@/lib/supabase/client";
import { useJob } from "@/lib/use-job";
import { CREDITS_CHANGED } from "@/components/CreditsPill";
import { CreateVideo } from "./CreateVideo";
import { IdeaCards, type PictureOptions } from "./IdeaCards";
import { MakingSteps } from "./MakingSteps";

const LOOK_AGAIN_MS = 3_000;

/** The job that is running for a draft. A post takes two jobs, one after the other, so the draft itself is watched. */
function useRunningJob(draft: CreateDraft): string | null {
  const router = useRouter();
  const [jobId, setJobId] = useState(draft.job_id);
  const live = draft.status === "thinking" || draft.status === "making";
  useEffect(() => setJobId(draft.job_id), [draft.job_id]);
  useEffect(() => {
    if (!live) return;
    const supabase = createClient();
    let stopped = false;
    const timer = setInterval(async () => {
      const { data } = await supabase.from("create_drafts").select("status, job_id").eq("id", draft.id).maybeSingle();
      if (stopped || !data) return; // could not be read just now: the next look finds it
      if (data.status !== draft.status) router.refresh();
      else if (data.job_id) setJobId(data.job_id);
    }, LOOK_AGAIN_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [live, draft.id, draft.status, router]);
  return live ? jobId : null;
}

interface DraftViewProps {
  draft: CreateDraft;
  /** Of a planned post. */
  strategyId?: string;
  studioJob: StudioJob | null;
  carousel: CarouselJob | null;
  video: VideoJob | null;
  videoRate: number | null;
  balance: number;
  signedUrls: Record<string, string>;
  formats: CreateFormat[];
  pictures: PictureOptions;
  savedLooks: SavedLook[];
  canSaveLook: boolean;
  /** Its place in the conversation. */
  turn: Turn;
}

/** One request, from three ideas to a finished post for every platform. */
export function DraftView({ draft, strategyId, studioJob, carousel, video, videoRate, balance, signedUrls, formats, pictures, savedLooks, canSaveLook, turn }: DraftViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const jobId = useRunningJob(draft);
  // credits are spent as the steps go: the number in the top bar is read again each time something moves
  useEffect(() => {
    window.dispatchEvent(new Event(CREDITS_CHANGED));
  }, [draft.status, jobId]);
  const picked = draft.picked === null ? null : draft.ideas[draft.picked];
  const isVideo = Boolean(picked && isVideoFormat(picked.format));
  // Moving slides are written as slides first; what is shown is the video.
  const slides = isVideo ? null : carousel;

  function stop() {
    startTransition(async () => {
      const res = await stopMakingAction({ draftId: draft.id });
      if (!res.ok) notify(res.error.message, "error");
      else notify(res.data.result === "stopping" ? "Stopping…" : "Stopped", "success");
      router.refresh();
    });
  }

  /** From the step that failed: what was made before it is kept. */
  function retry() {
    startTransition(async () => {
      const s = draft.settings;
      const res =
        draft.picked === null
          ? await newIdeasAction({ draftId: draft.id })
          : await makeIdeaAction({
              draftId: draft.id,
              idea: draft.picked,
              ...(s.model && { model: s.model, aspectRatio: s.aspect_ratio, variantCount: s.variant_count, design: s.design ?? "none" }),
              ...(isVideo && { ...(s.aspect_ratio && { aspectRatio: s.aspect_ratio }), ...(s.scenes && { scenes: s.scenes }), ...(s.voiceover !== undefined && { voiceover: s.voiceover }), music: s.music ?? false }),
            });
      if (!res.ok) notify(res.error.message, "error");
      else router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {turn.showAsk && (
        <UserBubble>
          <div className="flex flex-wrap items-center gap-1.5">
            {draft.platforms.map((p) => (
              <PlatformBadge key={p} platform={p} />
            ))}
            {draft.file_path &&
              (signedUrls[draft.file_path] && draft.file_kind === "picture" ? (
                <img src={signedUrls[draft.file_path]} alt={draft.file_name ?? "The attached picture"} className="h-10 w-10 rounded-lg object-cover" />
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <FileText className="h-3.5 w-3.5" /> {draft.file_name}
                </span>
              ))}
          </div>
          <p className="whitespace-pre-line">{draft.ask}</p>
          {turn.skill && <p className="text-[11px] text-muted-foreground">Skill: {turn.skill}</p>}
        </UserBubble>
      )}
      {turn.notes.map((n, i) => (
        <UserBubble key={i}>{n}</UserBubble>
      ))}
      {picked && <UserBubble>Make “{picked.title}”</UserBubble>}
      {turn.changes.map((c) => (
        <UserBubble key={c.id}>
          <p>{c.note}</p>
          {c.failed && <p className="text-[11px] text-destructive">{c.failed}</p>}
        </UserBubble>
      ))}

      <AgentTurn name={turn.agent} action={strategyId ? <BackToPlan strategyId={strategyId} /> : undefined}>
      {picked && draft.status !== "done" && (
        <p className="text-sm text-foreground">
          <span className="font-semibold">{picked.title}</span> <span className="text-muted-foreground">{picked.what}</span>
        </p>
      )}

      {draft.status === "thinking" && (
        <div className="space-y-2">
          {jobId ? <JobProgress jobId={jobId} label={CREATE_STEP_LABEL} /> : <p className="card p-4 text-sm text-muted-foreground">Waiting for its turn…</p>}
        </div>
      )}
      {draft.status === "making" && picked && (
        <MakingSteps
          title={`Making: ${CREATE_FORMAT_LABEL[picked.format]}`}
          steps={makingSteps(picked.format, { slides: picked.slides ?? undefined, soundCredits: draft.settings.voiceover || draft.settings.music ? 1 : 0, designed: Boolean(draft.settings.design) })}
          jobId={jobId}
          onStop={stop}
          stopping={isPending}
        />
      )}

      {draft.error_message && (draft.status === "failed" || draft.status === "ready") && (
        <div role="alert" className="panel flex flex-col justify-between gap-3 !bg-destructive/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{draft.error_message}</span>
          </div>
          {draft.status === "failed" && (
            <Button onClick={retry} loading={isPending} className="min-h-[40px] shrink-0">
              <RefreshCw className="mr-1.5 h-4 w-4" /> Try again
            </Button>
          )}
        </div>
      )}

      {draft.status === "ready" && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Pick one</h2>
          <IdeaCards draft={draft} formats={formats} pictures={pictures} videoRate={videoRate} balance={balance} />
        </section>
      )}

      {draft.status === "done" && (studioJob || slides) && (
        <section className="space-y-3">
          {studioJob && <PictureResult studioJob={studioJob} signedUrls={signedUrls} savedLooks={savedLooks} canSaveLook={canSaveLook} />}
          {slides && <SlidesResult carousel={slides} signedUrls={signedUrls} />}
          <p className="text-xs text-muted-foreground">
            Want to change details?{" "}
            <Link href={studioJob ? `/studio?job=${studioJob.id}` : `/carousel-studio?job=${slides!.id}`} className="font-semibold text-primary hover:underline">
              Open it in {studioJob ? "AI Studio" : "Carousel Studio"}
            </Link>
          </p>
        </section>
      )}
      {draft.status === "done" && isVideo && video && <CreateVideo video={video} signedUrls={signedUrls} balance={balance} />}
      {draft.status === "done" && !studioJob && !slides && !(isVideo && video) && <p className="card p-6 text-center text-sm text-muted-foreground">This post was deleted. The ideas are still here.</p>}

      {turn.last && picked && (draft.status === "done" || draft.status === "failed") && draft.ideas.length > 1 && (
        <details className="panel !p-3">
          <summary className="cursor-pointer text-sm font-semibold text-foreground">The other ideas</summary>
          <div className="mt-3">
            <IdeaCards draft={draft} formats={formats} pictures={pictures} videoRate={videoRate} balance={balance} rest />
          </div>
        </details>
      )}
      </AgentTurn>
    </div>
  );
}

function PictureResult({ studioJob, signedUrls, savedLooks, canSaveLook }: { studioJob: StudioJob; signedUrls: Record<string, string>; savedLooks: SavedLook[]; canSaveLook: boolean }) {
  const router = useRouter();
  const [started, setStarted] = useState<string | null>(null);
  return (
    <StudioJobPanel
      studioJob={studioJob}
      signedUrls={signedUrls}
      savedLooks={savedLooks}
      canSaveLook={canSaveLook}
      startedJobId={started}
      onStarted={(_id, jobId) => setStarted(jobId)}
      onReplaced={(id) => router.push(`/studio?job=${id}`)}
      bare
    />
  );
}

function SlidesResult({ carousel, signedUrls }: { carousel: CarouselJob; signedUrls: Record<string, string> }) {
  const router = useRouter();
  const [started, setStarted] = useState<string | null>(null);
  // A change is two jobs: the words, then the drawing. The row says which one is running.
  const working = carousel.status === "drafting" || carousel.status === "rendering";
  const live = working ? carousel.job_id : started;
  const { finished } = useJob(live);
  const refreshedFor = useRef(new Set<string>());
  useEffect(() => {
    if (live && finished && !refreshedFor.current.has(live)) {
      refreshedFor.current.add(live);
      router.refresh();
    }
  }, [live, finished, router]);

  const busy = Boolean(live && !finished);
  // Slides that are already drawn stay on the screen while a change is made.
  if (busy && !carousel.outputs?.slides?.length) return <JobProgress jobId={live!} label={CREATE_STEP_LABEL} />;
  return (
    <>
      {busy && <JobProgress jobId={live!} label={CREATE_STEP_LABEL} />}
      {carousel.status === "failed" && carousel.error_message && (
        <p role="alert" className="panel !bg-destructive/10 p-4 text-sm text-destructive">
          {carousel.error_message}
        </p>
      )}
      <CarouselRenderPanel
        key={carousel.updated_at}
        carousel={carousel}
        signedUrls={signedUrls}
        changing={busy || working}
        onRenderStarted={(jobId) => {
          setStarted(jobId);
          router.refresh();
        }}
        onSaved={() => router.refresh()}
      />
    </>
  );
}
