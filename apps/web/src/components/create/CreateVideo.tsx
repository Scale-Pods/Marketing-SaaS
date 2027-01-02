"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Film } from "lucide-react";
import { CREATE_STEP_LABEL, DEFAULT_ENGINE, DEFAULT_RESOLUTION, SECONDS_PER_FILMED_SCENE, creditsText, filmingSteps, runNeeds, type StudioPlatformId, type VideoEstimate } from "@growth-os/shared";
import type { VideoJob } from "@growth-os/db";
import { estimateVideoAction, generateVideoAction, stopVideoAction } from "@/app/(app)/video-studio/actions";
import { JobProgress } from "@/components/JobProgress";
import { PlatformTabs, PostText } from "@/components/posts/PlatformWords";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { ResultCard } from "@/components/video/VideoWorkPanel";
import { useJob } from "@/lib/use-job";
import { CREDITS_CHANGED } from "@/components/CreditsPill";
import { ConfirmMake } from "./ConfirmMake";
import { MakingSteps } from "./MakingSteps";

const LOOK_AGAIN_MS = 4_000;

/** A video made from the Create screen: the scenes in plain words, one price and one button, then the video. */
export function CreateVideo({ video, signedUrls, balance }: { video: VideoJob; signedUrls: Record<string, string>; balance: number }) {
  const router = useRouter();
  const [started, setStarted] = useState<string | null>(null);
  const working = video.status === "drafting" || video.status === "generating";
  const live = working ? video.job_id : started;
  const { finished } = useJob(live);
  const refreshedFor = useRef(new Set<string>());
  useEffect(() => {
    if (live && finished && !refreshedFor.current.has(live)) {
      refreshedFor.current.add(live);
      router.refresh();
    }
  }, [live, finished, router]);
  // While it is filmed, look again every few seconds so each finished scene shows.
  useEffect(() => {
    if (video.status !== "generating") return;
    const timer = setInterval(() => router.refresh(), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [video.status, router]);

  const filming = video.status === "generating" || Boolean(started && !finished);
  const { notify } = useToast();
  const [stopping, startStop] = useTransition();
  const madeShots = video.shots.filter((s) => s.status === "done").length;
  useEffect(() => {
    window.dispatchEvent(new Event(CREDITS_CHANGED));
  }, [video.status, madeShots]);
  const stop = () =>
    startStop(async () => {
      const res = await stopVideoAction({ videoJobId: video.id });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Stopping…", "success");
      router.refresh();
    });

  if (video.status === "done") return <ResultCard video={video} signedUrls={signedUrls} access="full" onChanged={() => router.refresh()} />;
  if (filming && video.mode === "clips") {
    if (video.status !== "generating") return <JobProgress jobId={started!} label={CREATE_STEP_LABEL} />;
    const now = video.shots.find((s) => s.status === "generating")?.started_at;
    return (
      <MakingSteps
        title="Filming your video"
        steps={filmingSteps({ scenes: video.shots.length, credits: 0, voiceover: video.voiceover, music: video.music })}
        jobId={video.job_id}
        onStop={stop}
        stopping={stopping}
        part={now ? { startedAt: now, seconds: SECONDS_PER_FILMED_SCENE } : undefined}
      />
    );
  }
  if (video.mode !== "clips") {
    return (
      <p role="alert" className="panel !bg-destructive/10 p-4 text-sm text-destructive">
        {video.error_message ?? "The video is not ready yet."}{" "}
        <Link href={`/video-studio?job=${video.id}`} className="font-semibold underline">
          Open it in Video Studio
        </Link>
      </p>
    );
  }
  return (
    <Scenes
      key={video.updated_at}
      video={video}
      balance={balance}
      onStarted={(jobId) => {
        setStarted(jobId);
        router.refresh();
      }}
    />
  );
}

function Scenes({ video, balance, onStarted }: { video: VideoJob; balance: number; onStarted: (jobId: string) => void }) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [estimate, setEstimate] = useState<VideoEstimate | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<StudioPlatformId>(video.platform);
  const total = video.shots.reduce((n, s) => n + s.seconds, 0);

  // The same sum the server charges: only what is not made yet.
  useEffect(() => {
    let cancelled = false;
    void estimateVideoAction({ engine: video.engine ?? DEFAULT_ENGINE, resolution: video.resolution ?? DEFAULT_RESOLUTION, ...runNeeds(video), videoJobId: video.id }).then((res) => {
      if (cancelled) return;
      if (res.ok) setEstimate(res.data.estimate);
      else setProblem(res.error.message);
    });
    return () => {
      cancelled = true;
    };
  }, [video]);

  function make() {
    startTransition(async () => {
      const res = await generateVideoAction({ videoJobId: video.id });
      if (!res.ok) notify(res.error.message, "error");
      else onStarted(res.data.jobId);
    });
  }

  const short = estimate !== null && estimate.credits > balance;
  const [asking, setAsking] = useState(false);

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">The scenes</h3>
        <span className="text-xs text-muted-foreground">
          {total} seconds · {video.aspect_ratio}
        </span>
      </div>

      {video.status === "failed" && (
        <p role="alert" className="panel flex items-start gap-2 !bg-destructive/10 !p-3 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {video.error_message ?? "The video did not finish."}
            {video.shots.some((s) => s.status === "done") && " The scenes that were filmed are kept and not paid for again."}
          </span>
        </p>
      )}

      <ol className="space-y-2">
        {video.shots.map((s, i) => (
          <li key={s.idx} className="panel !p-3 text-xs">
            <p className="font-semibold text-foreground">
              Scene {i + 1} · {s.seconds} s{s.status === "done" ? " · filmed" : ""}
            </p>
            <p className="mt-1 leading-relaxed text-muted-foreground">{s.scene}</p>
            {s.on_screen_text && <p className="mt-1.5 text-foreground">On screen: “{s.on_screen_text}”</p>}
          </li>
        ))}
      </ol>

      {video.voiceover && video.voice_script && (
        <div className="panel !p-3 text-xs">
          <p className="font-semibold text-foreground">The voice says</p>
          <p className="mt-1 leading-relaxed text-muted-foreground">{video.voice_script}</p>
        </div>
      )}

      <PlatformTabs platforms={[video.platform, ...video.versions.map((v) => v.platform)]} value={shown} onChange={setShown} />
      <PostText words={video.versions.find((v) => v.platform === shown) ?? video.copy} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-4">
        <p className="text-xs text-muted-foreground">
          {problem ?? (estimate ? `About ${estimate.minutes} min. You pay only for what is filmed.` : "Working out the price…")}
        </p>
        <Button onClick={() => setAsking(true)} loading={isPending} disabled={!estimate || estimate.overCeiling || short} className="min-h-[44px]">
          <Film className="mr-1.5 h-4 w-4" />
          {video.status === "failed" ? "Try again" : "Make the video"}
          {estimate ? ` · ${creditsText(estimate.credits)}` : ""}
        </Button>
      </div>
      {short && (
        <p role="status" className="text-xs text-destructive">
          You have {creditsText(balance)} and this needs {creditsText(estimate!.credits)}. The scenes are kept: film them once there are enough credits.
        </p>
      )}
      {estimate && (
        <ConfirmMake
          open={asking}
          what="Film this video"
          steps={filmingSteps({ scenes: video.shots.filter((s) => s.status !== "done").length, credits: estimate.credits, voiceover: video.voiceover, music: video.music })}
          credits={estimate.credits}
          balance={balance}
          yes="Yes, film it"
          busy={isPending}
          onClose={() => setAsking(false)}
          onYes={() => {
            setAsking(false);
            make();
          }}
        />
      )}
      <p className="text-xs text-muted-foreground">
        Want different scenes?{" "}
        <Link href={`/video-studio?job=${video.id}`} className="font-semibold text-primary hover:underline">
          Edit them in Video Studio
        </Link>
      </p>
    </Card>
  );
}
