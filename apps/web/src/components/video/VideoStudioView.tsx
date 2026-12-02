"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Clapperboard, Film, Lock, Music, Plus, Sparkles, Volume2 } from "lucide-react";
import {
  DEFAULT_ENGINE,
  MAX_SHOTS,
  SHOT_SECONDS,
  STUDIO_PLATFORMS,
  VIDEO_CEILING_USD,
  VIDEO_PRICE_PER_SECOND,
  VIDEO_RESOLUTIONS,
  VIDEO_TYPES,
  VOICES,
  estimateVideo,
  getVideoType,
  type ShotSeconds,
  type VideoResolution,
} from "@growth-os/shared";
import type { Brand, CarouselJob, VideoJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { startMotionVideoAction, startVideoStoryboardAction } from "@/app/video-studio/actions";
import { VideoWorkPanel, type VideoAccess } from "./VideoWorkPanel";

type CarouselChoice = Pick<CarouselJob, "id" | "brand_id" | "topic" | "platform" | "aspect_ratio" | "slide_count" | "status" | "created_at">;

interface VideoStudioViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  videos: VideoJob[];
  carousels: CarouselChoice[];
  signedUrls: Record<string, string>;
  access: VideoAccess;
}

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

const STATUS_LABEL: Record<VideoJob["status"], string> = {
  drafting: "Writing storyboard",
  draft_ready: "Storyboard ready",
  generating: "Making the video",
  done: "Done",
  failed: "Failed",
};

export function VideoStudioView({ brands, defaultBrandId, videos, carousels, signedUrls, access }: VideoStudioViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [brandId, setBrandId] = useState(defaultBrandId ?? brands[0]?.id ?? "");
  const [mode, setMode] = useState<"clips" | "motion">("clips");
  const [activeId, setActiveId] = useState<string | null>(null);

  // clips setup
  const [videoType, setVideoType] = useState<string>(VIDEO_TYPES[0]!.id);
  const [topic, setTopic] = useState("");
  const [platform, setPlatform] = useState<(typeof STUDIO_PLATFORMS)[number]>("instagram");
  const [aspect, setAspect] = useState<"9:16" | "16:9">("9:16");
  const [resolution, setResolution] = useState<VideoResolution>("720p");
  const [shotCount, setShotCount] = useState<number>(VIDEO_TYPES[0]!.defaultShots);
  const [seconds, setSeconds] = useState<ShotSeconds>(VIDEO_TYPES[0]!.defaultSeconds);
  const [voiceover, setVoiceover] = useState<boolean>(VIDEO_TYPES[0]!.wantsVoiceover);
  const [voiceId, setVoiceId] = useState<string>(VOICES.find((v) => v.recommended)?.id ?? VOICES[0]!.id);
  const [music, setMusic] = useState(true);

  // motion setup
  const [carouselId, setCarouselId] = useState<string | null>(null);
  const [motionVoice, setMotionVoice] = useState(false);
  const [motionMusic, setMotionMusic] = useState(false);

  const brandVideos = useMemo(() => videos.filter((v) => v.brand_id === brandId).slice(0, 20), [videos, brandId]);
  const brandCarousels = useMemo(() => carousels.filter((c) => c.brand_id === brandId), [carousels, brandId]);
  const active = activeId ? (videos.find((v) => v.id === activeId) ?? null) : null;

  const liveJobId = active && (active.status === "drafting" || active.status === "generating") ? active.job_id : null;
  const { finished } = useJob(liveJobId);
  const refreshed = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (liveJobId && finished && !refreshed.current.has(liveJobId)) {
      refreshed.current.add(liveJobId);
      router.refresh();
    }
  }, [liveJobId, finished, router]);
  // Gentle polling while working, so shot progress stays right even if Realtime drops.
  useEffect(() => {
    if (!liveJobId) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [liveJobId, router]);

  const preview = useMemo(
    () => estimateVideo({ engine: DEFAULT_ENGINE, resolution, shots: Array.from({ length: shotCount }, () => ({ seconds })), voiceover, music }),
    [resolution, shotCount, seconds, voiceover, music],
  );
  const motionNeedsSpend = motionVoice || motionMusic;

  if (brands.length === 0) {
    return <EmptyState icon={<Film className="h-5 w-5" />} title="Create a brand first" hint="Video Studio uses your brand colours, logo and name. Add a brand in settings first." />;
  }

  function pickType(id: string) {
    setVideoType(id);
    const t = getVideoType(id);
    if (t) {
      setShotCount(t.defaultShots);
      setSeconds(t.defaultSeconds);
      setVoiceover(t.wantsVoiceover);
    }
  }

  function startStoryboard() {
    if (!topic.trim()) {
      notify("Enter a topic first.", "error");
      return;
    }
    startTransition(async () => {
      const res = await startVideoStoryboardAction({
        brandId,
        topic: topic.trim(),
        platform,
        videoType,
        aspectRatio: aspect,
        resolution,
        shotCount,
        seconds,
        voiceover,
        voiceId: voiceover ? voiceId : undefined,
        music,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setActiveId(res.data.videoJobId);
      notify("Writing your storyboard…", "success");
      router.refresh();
    });
  }

  function startMotion() {
    if (!carouselId) {
      notify("Pick a carousel first.", "error");
      return;
    }
    startTransition(async () => {
      const res = await startMotionVideoAction({ carouselJobId: carouselId, voiceover: motionVoice, voiceId: motionVoice ? voiceId : undefined, music: motionMusic });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setActiveId(res.data.videoJobId);
      notify("Making your motion video…", "success");
      router.refresh();
    });
  }

  const typeInfo = getVideoType(videoType);

  return (
    <div className="space-y-6">
      {access === "view" && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-glass-border bg-panel/50 p-3 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5" />
          You can look at videos here. Making one needs Edit or Full access to Video Studio.
        </p>
      )}

      {!active && (
        <Card className="space-y-5 p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-base font-bold text-foreground">1. How do you want to make it?</h2>
              <p className="text-xs text-muted-foreground">AI clips are paid and capped at ${VIDEO_CEILING_USD} per video. Motion graphics animate your carousel slides for free.</p>
            </div>
            {brands.length > 1 && (
              <div className="w-full space-y-1 sm:max-w-xs">
                <label htmlFor="video-brand" className="text-xs font-semibold text-foreground">
                  Brand
                </label>
                <select
                  id="video-brand"
                  value={brandId}
                  onChange={(e) => {
                    setBrandId(e.target.value);
                    setCarouselId(null);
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
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ModeButton selected={mode === "clips"} onClick={() => setMode("clips")} title="AI video clips" badge={<Badge tone="blue">Paid (max ${VIDEO_CEILING_USD})</Badge>} text="Cinematic AI footage for each shot, with your logo and words added on top." />
            <ModeButton selected={mode === "motion"} onClick={() => setMode("motion")} title="Motion graphics" badge={<Badge tone="green">Free</Badge>} text="Your carousel slides, animated and joined into one video." />
          </div>

          {mode === "clips" ? (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {VIDEO_TYPES.map((vt) => {
                  const selected = videoType === vt.id;
                  return (
                    <button
                      key={vt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => pickType(vt.id)}
                      className={`flex min-h-[68px] items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${selected ? "border-primary/60 bg-primary/10 text-foreground" : "border-glass-border bg-panel/50 text-foreground hover:bg-panel/80"}`}
                    >
                      <div className="min-w-0">
                        <p className={`text-xs font-semibold ${selected ? "text-primary" : ""}`}>{vt.label}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{vt.bestFor}</p>
                      </div>
                      {selected && (
                        <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary text-ctaText">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="video-topic" className="text-xs font-semibold text-foreground">
                  Topic
                </label>
                <input id="video-topic" type="text" value={topic} maxLength={1000} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Why fresh roasted coffee tastes better" className={INPUT_CLASS} />
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <Field label="Platform">
                  <select value={platform} onChange={(e) => setPlatform(e.target.value as typeof platform)} className={INPUT_CLASS}>
                    {STUDIO_PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {p.charAt(0).toUpperCase() + p.slice(1)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Shape">
                  <select value={aspect} onChange={(e) => setAspect(e.target.value as "9:16" | "16:9")} className={INPUT_CLASS}>
                    <option value="9:16">Vertical 9:16</option>
                    <option value="16:9">Wide 16:9</option>
                  </select>
                </Field>
                <Field label="Quality">
                  <select value={resolution} onChange={(e) => setResolution(e.target.value as VideoResolution)} className={INPUT_CLASS}>
                    {VIDEO_RESOLUTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r} (${VIDEO_PRICE_PER_SECOND[DEFAULT_ENGINE][r]}/s)
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Shots">
                  <select value={shotCount} onChange={(e) => setShotCount(Number(e.target.value))} className={INPUT_CLASS}>
                    {Array.from({ length: MAX_SHOTS }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Each shot">
                  <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value) as ShotSeconds)} className={INPUT_CLASS}>
                    {SHOT_SECONDS.map((s) => (
                      <option key={s} value={s}>
                        {s} seconds
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-glass-border bg-panel/50 p-3.5">
                  <SwitchRow icon={<Volume2 className="h-4 w-4 text-primary" />} label="Voiceover" on={voiceover} onChange={setVoiceover} />
                  {voiceover && (
                    <select aria-label="Voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className={INPUT_CLASS}>
                      {VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.id} ({v.tone})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="rounded-xl border border-glass-border bg-panel/50 p-3.5">
                  <SwitchRow icon={<Music className="h-4 w-4 text-primary" />} label="Background music" on={music} onChange={setMusic} />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-glass-border pt-4">
                <div className="text-xs">
                  <p className="font-semibold text-foreground">
                    About {preview.credits} credits (${preview.totalUsd.toFixed(2)} / ₹{Math.round(preview.inr).toLocaleString("en-IN")}) for the whole video
                  </p>
                  <p className="text-muted-foreground">
                    {typeInfo?.label}: {shotCount} × {seconds}s = {shotCount * seconds}s. Writing the storyboard costs about 1 credit now; the video itself is charged only after you confirm its price.
                  </p>
                  {preview.overCeiling && <p className="mt-1 text-destructive">That is over the ${VIDEO_CEILING_USD} limit for one video. Use fewer or shorter shots, or a lower quality.</p>}
                </div>
                <Button type="button" loading={isPending} disabled={access !== "full" || preview.overCeiling} onClick={startStoryboard} className="min-h-[40px]">
                  <Sparkles className="mr-1.5 h-4 w-4" />
                  Write storyboard
                </Button>
              </div>
              {access !== "full" && <p className="text-xs text-muted-foreground">Writing a storyboard costs credits, so it needs Full access to Video Studio.</p>}
            </>
          ) : (
            <>
              {brandCarousels.length === 0 ? (
                <EmptyState icon={<Clapperboard className="h-5 w-5" />} title="No carousels with slides yet" hint="Write the slides of a carousel in Carousel Studio first. A motion video animates those slides." />
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {brandCarousels.map((c) => {
                    const selected = carouselId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setCarouselId(c.id)}
                        className={`rounded-xl border p-3 text-left text-xs transition-colors ${selected ? "border-primary/60 bg-primary/10" : "border-glass-border bg-panel/50 hover:bg-panel/80"}`}
                      >
                        <p className="line-clamp-2 font-semibold text-foreground">{c.topic}</p>
                        <p className="mt-1 text-muted-foreground">
                          {c.slide_count} slides · {c.platform} · {c.aspect_ratio}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-glass-border bg-panel/50 p-3.5">
                  <SwitchRow icon={<Volume2 className="h-4 w-4 text-primary" />} label="Voiceover (a few cents)" on={motionVoice} onChange={setMotionVoice} />
                  {motionVoice && (
                    <select aria-label="Voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className={INPUT_CLASS}>
                      {VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.id} ({v.tone})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="rounded-xl border border-glass-border bg-panel/50 p-3.5">
                  <SwitchRow icon={<Music className="h-4 w-4 text-primary" />} label="Background music (a few cents)" on={motionMusic} onChange={setMotionMusic} />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-glass-border pt-4">
                <p className="text-xs text-muted-foreground">
                  {motionNeedsSpend ? "A voiceover or music costs a few cents and needs Full access." : "Free: no AI is used."}
                </p>
                <Button type="button" loading={isPending} disabled={!carouselId || access === "view" || (motionNeedsSpend && access !== "full")} onClick={startMotion} className="min-h-[40px]">
                  <Sparkles className="mr-1.5 h-4 w-4" />
                  Make motion video
                </Button>
              </div>
            </>
          )}
        </Card>
      )}

      {active && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-gradient-to-r from-card via-card to-primary/5 p-3.5 sm:px-5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{active.topic}</p>
              <p className="text-xs text-muted-foreground">
                {active.mode === "motion" ? "Motion graphics" : "AI video clips"} · {STATUS_LABEL[active.status]}
              </p>
            </div>
            <Button variant="ghost" onClick={() => setActiveId(null)} className="min-h-[40px]">
              <Plus className="mr-1.5 h-4 w-4" />
              New video
            </Button>
          </div>

          {liveJobId && <JobProgress jobId={liveJobId} label={active.status === "drafting" ? "Writing the storyboard" : active.mode === "motion" ? "Making the motion video" : "Making the video"} />}

          <VideoWorkPanel video={active} signedUrls={signedUrls} access={access} onChanged={() => router.refresh()} />
        </>
      )}

      <Card className="space-y-3 p-5 sm:p-6">
        <h2 className="text-base font-bold text-foreground">Your videos</h2>
        {brandVideos.length === 0 ? (
          <EmptyState icon={<Film className="h-5 w-5" />} title="No videos yet" hint="Videos you make appear here, with what each one cost." />
        ) : (
          <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {brandVideos.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  onClick={() => {
                    setBrandId(v.brand_id);
                    setActiveId(v.id);
                  }}
                  className={`w-full rounded-xl border p-3 text-left text-xs transition-colors ${active?.id === v.id ? "border-primary/60 bg-primary/10" : "border-glass-border bg-panel/50 hover:bg-panel/80"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="line-clamp-1 font-semibold text-foreground">{v.topic}</span>
                    <Badge tone={v.status === "done" ? "green" : v.status === "failed" ? "orange" : "blue"}>{STATUS_LABEL[v.status]}</Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {v.mode === "motion" ? "Motion graphics" : "AI clips"} · {new Date(v.created_at).toLocaleDateString()}
                    {v.cost_usd > 0 ? ` · $${v.cost_usd.toFixed(2)}` : ""}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1 text-xs font-semibold text-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

function ModeButton({ selected, onClick, title, badge, text }: { selected: boolean; onClick: () => void; title: string; badge: React.ReactNode; text: string }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`rounded-xl border p-4 text-left transition-colors ${selected ? "border-primary/60 bg-primary/10" : "border-glass-border bg-panel/50 hover:bg-panel/80"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{title}</span>
        {badge}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{text}</p>
    </button>
  );
}

function SwitchRow({ icon, label, on, onChange }: { icon: React.ReactNode; label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
        {icon}
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className={`min-h-[32px] rounded-lg border px-3 text-xs font-semibold ${on ? "border-primary/40 bg-primary/15 text-primary" : "border-glass-border bg-background/60 text-muted-foreground"}`}
      >
        {on ? "On" : "Off"}
      </button>
    </div>
  );
}
