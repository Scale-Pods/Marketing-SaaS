"use client";

import { useState, useTransition } from "react";
import { Clapperboard, Music, Sparkles, Target, TrendingUp, Type, Volume2, Wand2 } from "lucide-react";
import { clsx } from "clsx";
import {
  DEFAULT_ENGINE,
  ESTIMATED_CREDITS,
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
import type { Brand, CarouselJob, Strategy, TrendSignal } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { Chip } from "@/components/trend-alerts/Chip";
import { startMotionVideoAction, startVideoStoryboardAction } from "@/app/(app)/video-studio/actions";
import type { PlannedPick } from "@/lib/planned-post";
import type { VideoAccess } from "./VideoWorkPanel";

export type CarouselChoice = Pick<CarouselJob, "id" | "brand_id" | "topic" | "platform" | "aspect_ratio" | "slide_count" | "status" | "created_at">;

type Source = "topic" | "trend" | "strategy";
type Platform = (typeof STUDIO_PLATFORMS)[number];

const SOURCES: { value: Source; label: string; icon: typeof Type }[] = [
  { value: "trend", label: "A live trend", icon: TrendingUp },
  { value: "strategy", label: "The strategy", icon: Target },
  { value: "topic", label: "My own topic", icon: Type },
];
const PLATFORM_LABEL: Record<Platform, string> = { instagram: "Instagram", linkedin: "LinkedIn", facebook: "Facebook", x: "X", youtube: "YouTube" };

interface Props {
  brands: Brand[];
  defaultBrandId: string;
  carousels: CarouselChoice[];
  signals: TrendSignal[];
  strategies: Strategy[];
  access: VideoAccess;
  /** A planned post picked on the Strategy screen. */
  initialPlanned: PlannedPick | null;
  onClose: () => void;
  onStarted: (videoJobId: string, brandId: string) => void;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-20 shrink-0 text-xs font-semibold text-foreground">{label}</span>
      {children}
    </div>
  );
}

/** Everything chosen before a video is started. Nothing paid is made from here beyond the storyboard. */
export function NewVideoModal({ brands, defaultBrandId, carousels, signals, strategies, access, initialPlanned, onClose, onStarted }: Props) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [brandId, setBrandId] = useState(defaultBrandId);
  const [mode, setMode] = useState<"clips" | "motion">("clips");
  const [videoType, setVideoType] = useState<string>(VIDEO_TYPES[0]!.id);
  const plannedItem = strategies.find((s) => s.id === initialPlanned?.strategyId)?.content_calendar?.[initialPlanned!.index];
  const [source, setSource] = useState<Source>(plannedItem ? "strategy" : "topic");
  const [topic, setTopic] = useState(plannedItem?.title ?? "");
  const [platform, setPlatform] = useState<Platform>(STUDIO_PLATFORMS.find((p) => p === plannedItem?.platform.toLowerCase()) ?? "instagram");
  const [aspect, setAspect] = useState<"9:16" | "16:9">("9:16");
  const [resolution, setResolution] = useState<VideoResolution>("720p");
  const [shotCount, setShotCount] = useState<number>(VIDEO_TYPES[0]!.defaultShots);
  const [seconds, setSeconds] = useState<ShotSeconds>(VIDEO_TYPES[0]!.defaultSeconds);
  const [voiceover, setVoiceover] = useState<boolean>(VIDEO_TYPES[0]!.wantsVoiceover);
  const [voiceId, setVoiceId] = useState<string>(VOICES.find((v) => v.recommended)?.id ?? VOICES[0]!.id);
  const [music, setMusic] = useState(true);
  const [carouselId, setCarouselId] = useState("");

  const type = getVideoType(videoType);
  const brandSignals = signals.filter((s) => s.brand_id === brandId);
  const planned = strategies.filter((s) => s.brand_id === brandId).flatMap((s) => (s.content_calendar ?? []).map((item, i) => ({ key: `${s.id}:${i}`, item })));
  const brandCarousels = carousels.filter((c) => c.brand_id === brandId);
  const preview = estimateVideo({ engine: DEFAULT_ENGINE, resolution, shots: Array.from({ length: shotCount }, () => ({ seconds })), voiceover, music });
  const motionNeedsSpend = mode === "motion" && (voiceover || music);

  function pickType(id: string) {
    setVideoType(id);
    const t = getVideoType(id);
    if (!t) return;
    setShotCount(t.defaultShots);
    setSeconds(t.defaultSeconds);
    setVoiceover(t.wantsVoiceover);
  }

  function pickMode(next: "clips" | "motion") {
    setMode(next);
    // Motion graphics are free unless a voice or music is added, so both start off.
    setVoiceover(next === "clips" ? (type?.wantsVoiceover ?? false) : false);
    setMusic(next === "clips");
  }

  function start() {
    startTransition(async () => {
      const res =
        mode === "clips"
          ? await startVideoStoryboardAction({ brandId, topic: topic.trim(), platform, videoType, aspectRatio: aspect, resolution, shotCount, seconds, voiceover, voiceId: voiceover ? voiceId : undefined, music })
          : await startMotionVideoAction({ carouselJobId: carouselId, voiceover, voiceId: voiceover ? voiceId : undefined, music });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(mode === "clips" ? "Writing your storyboard…" : "Making your motion video…", "success");
      onStarted(res.data.videoJobId, brandId);
    });
  }

  const ready = mode === "clips" ? Boolean(topic.trim()) && access === "full" && !preview.overCeiling : Boolean(carouselId) && access !== "view" && (!motionNeedsSpend || access === "full");

  return (
    <Modal open onClose={onClose} title="New video" size="xl">
      <div className="space-y-4">
        {brands.length > 1 && (
          <select aria-label="Brand" value={brandId} onChange={(e) => { setBrandId(e.target.value); setCarouselId(""); }} className="input w-full max-w-xs">
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}

        <div className="flex flex-wrap gap-2">
          <Chip active={mode === "clips"} onClick={() => pickMode("clips")}>
            <span className="flex items-center gap-1.5"><Wand2 className="h-3.5 w-3.5" /> AI video clips</span>
          </Chip>
          <Chip active={mode === "motion"} onClick={() => pickMode("motion")}>
            <span className="flex items-center gap-1.5"><Clapperboard className="h-3.5 w-3.5" /> Motion graphics</span>
          </Chip>
        </div>
        <p className="text-xs text-muted-foreground">
          {mode === "clips"
            ? `Real generated footage from written shot prompts. It costs money per second, shown before you commit, and one video can never cost more than $${VIDEO_CEILING_USD}.`
            : "Your carousel slides, animated and joined into one video. No AI video model, so it is free."}
        </p>

        {mode === "clips" ? (
          <>
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">What kind of video?</h3>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {VIDEO_TYPES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={videoType === t.id}
                    onClick={() => pickType(t.id)}
                    className={clsx("rounded-xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", videoType === t.id ? "border-primary bg-fill-secondary" : "border-border bg-fill-tertiary")}
                  >
                    <div className="text-xs font-semibold text-foreground">{t.label}</div>
                    <div className="mt-1 text-[11px] leading-snug text-muted-foreground">{t.bestFor}</div>
                  </button>
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">What is it about?</h3>
              <div className="flex flex-wrap gap-2">
                {SOURCES.map((s) => (
                  <Chip key={s.value} active={source === s.value} onClick={() => setSource(s.value)}>
                    <span className="flex items-center gap-1.5"><s.icon className="h-3.5 w-3.5" /> {s.label}</span>
                  </Chip>
                ))}
              </div>
              {source === "trend" &&
                (brandSignals.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No trends in the last 30 days. Run a scan on the Trends page first.</p>
                ) : (
                  <select aria-label="Trend" defaultValue="" onChange={(e) => setTopic(brandSignals.find((s) => s.id === e.target.value)?.topic ?? "")} className="input w-full">
                    <option value="">Pick a trend…</option>
                    {brandSignals.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.source} · {s.topic.slice(0, 90)}
                      </option>
                    ))}
                  </select>
                ))}
              {source === "strategy" &&
                (planned.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No planned posts for this brand yet. Generate a strategy first.</p>
                ) : (
                  <select
                    aria-label="Planned post"
                    defaultValue={plannedItem ? `${initialPlanned!.strategyId}:${initialPlanned!.index}` : ""}
                    onChange={(e) => {
                      const item = planned.find((p) => p.key === e.target.value)?.item;
                      setTopic(item?.title ?? "");
                      const p = STUDIO_PLATFORMS.find((x) => x === item?.platform.toLowerCase());
                      if (p) setPlatform(p);
                    }}
                    className="input w-full"
                  >
                    <option value="">Pick a planned post…</option>
                    {planned.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.item.scheduled_date ?? "Any day"} · {p.item.platform}: {p.item.title}
                      </option>
                    ))}
                  </select>
                ))}
              <textarea aria-label="Topic" rows={2} maxLength={1000} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, e.g. Why manual client onboarding breaks past twenty clients" className="input w-full" />
            </section>

            <section className="space-y-2.5">
              <Row label="Platform">
                {STUDIO_PLATFORMS.map((p) => (
                  <Chip key={p} active={platform === p} onClick={() => setPlatform(p)}>{PLATFORM_LABEL[p]}</Chip>
                ))}
              </Row>
              <Row label="Shape">
                <Chip active={aspect === "9:16"} onClick={() => setAspect("9:16")}>Vertical 9:16</Chip>
                <Chip active={aspect === "16:9"} onClick={() => setAspect("16:9")}>Wide 16:9</Chip>
              </Row>
              <Row label="Quality">
                {VIDEO_RESOLUTIONS.map((r) => (
                  <Chip key={r} active={resolution === r} onClick={() => setResolution(r)}>
                    {r} (${VIDEO_PRICE_PER_SECOND[DEFAULT_ENGINE][r]}/s)
                  </Chip>
                ))}
              </Row>
              <Row label="Shots">
                {Array.from({ length: MAX_SHOTS }, (_, i) => i + 1).map((n) => (
                  <Chip key={n} active={shotCount === n} onClick={() => setShotCount(n)}>{n}</Chip>
                ))}
              </Row>
              <Row label="Each shot">
                {SHOT_SECONDS.map((s) => (
                  <Chip key={s} active={seconds === s} onClick={() => setSeconds(s)}>{s}s</Chip>
                ))}
                <span className="text-xs text-muted-foreground">{shotCount * seconds}s in total</span>
              </Row>
            </section>
          </>
        ) : brandCarousels.length === 0 ? (
          <p className="panel !p-3 text-sm text-muted-foreground">No carousels with slides yet. Write one in Carousel Studio first.</p>
        ) : (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-foreground">Which carousel?</h3>
            <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
              {brandCarousels.map((c) => (
                <button key={c.id} type="button" aria-pressed={carouselId === c.id} onClick={() => setCarouselId(c.id)} className={clsx("rounded-xl border-2 p-3 text-left text-xs", carouselId === c.id ? "border-primary bg-fill-secondary" : "border-border bg-fill-tertiary")}>
                  <p className="line-clamp-2 font-semibold text-foreground">{c.topic}</p>
                  <p className="mt-1 text-muted-foreground">{c.slide_count} slides · {c.platform} · {c.aspect_ratio}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-2">
          <Row label="Audio">
            <Chip active={voiceover} onClick={() => setVoiceover((v) => !v)}>
              <span className="flex items-center gap-1.5"><Volume2 className="h-3.5 w-3.5" /> Voiceover</span>
            </Chip>
            <Chip active={music} onClick={() => setMusic((v) => !v)}>
              <span className="flex items-center gap-1.5"><Music className="h-3.5 w-3.5" /> Background music</span>
            </Chip>
            {voiceover && (
              <select aria-label="Voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className="input !min-h-[36px] !w-auto !py-1 text-xs">
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} ({v.tone})
                  </option>
                ))}
              </select>
            )}
          </Row>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-4">
          <div className="text-xs">
            {mode === "clips" ? (
              <>
                <p className="font-semibold text-foreground">
                  About {preview.credits} credits (${preview.totalUsd.toFixed(2)} / ₹{Math.round(preview.inr).toLocaleString("en-IN")}) for the whole video
                </p>
                <p className="text-muted-foreground">Writing the storyboard costs about {ESTIMATED_CREDITS["video.storyboard"] ?? 1} credit now. The video is charged only after you confirm its price.</p>
                {preview.overCeiling && <p className="text-destructive">That is over the ${VIDEO_CEILING_USD} limit for one video. Use fewer or shorter shots, or a lower quality.</p>}
                {access !== "full" && <p className="text-muted-foreground">Writing a storyboard costs credits, so it needs Full access to Video Studio.</p>}
              </>
            ) : (
              <p className="text-muted-foreground">{motionNeedsSpend ? "A voiceover or music costs a few cents and needs Full access." : "Free: no AI is used."}</p>
            )}
          </div>
          <Button onClick={start} loading={isPending} disabled={!ready} className="min-h-[40px]">
            <Sparkles className="mr-1.5 h-4 w-4" /> {mode === "clips" ? "Write the storyboard" : "Make motion video"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
