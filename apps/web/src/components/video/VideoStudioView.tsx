"use client";

import { useMemo, useState, useTransition } from "react";
import {
  BookmarkCheck,
  Check,
  Clock,
  Film,
  Lock,
  Music,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";
import type { Brand } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import {
  generateVideo,
  saveVideoToContent,
  startStoryboard,
  updateStoryboard,
  type VideoShotDraft,
} from "./pending-actions";
import { VideoCostModal } from "./VideoCostModal";

const VIDEO_TYPES = [
  { id: "explainer", label: "Explainer", hint: "Break down a concept clearly" },
  { id: "product-teaser", label: "Product teaser", hint: "Highlight a feature or launch" },
  { id: "testimonial", label: "Testimonial-style", hint: "Customer proof & outcome" },
  { id: "behind-scenes", label: "Behind the scenes", hint: "Authentic team or process look" },
  { id: "how-to", label: "How-to tutorial", hint: "Step-by-step quick walkthrough" },
  { id: "founder-story", label: "Founder story", hint: "Point of view & narrative" },
  { id: "feature-spotlight", label: "Feature spotlight", hint: "Deep dive on one benefit" },
  { id: "myth-vs-reality", label: "Myth vs reality", hint: "Contrast old vs new way" },
] as const;

const VOICES = [
  { id: "alloy", label: "Alloy (Neutral)" },
  { id: "nova", label: "Nova (Warm)" },
  { id: "echo", label: "Echo (Crisp)" },
  { id: "sage", label: "Sage (Calm)" },
] as const;

interface ShotProgress {
  idx: number;
  percent: number;
  status: "queued" | "running" | "done" | "failed";
}

interface VideoStudioViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  aiClipsIncluded?: boolean;
  shotProgress?: ShotProgress[];
  overallSecondsLeft?: number | null;
  previewVideoUrl?: string | null;
}

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function VideoStudioView({
  brands,
  defaultBrandId,
  aiClipsIncluded = false,
  shotProgress = [],
  overallSecondsLeft = null,
  previewVideoUrl = null,
}: VideoStudioViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [videoType, setVideoType] = useState<string>(VIDEO_TYPES[0].id);
  const [topic, setTopic] = useState("");
  const [postCopy, setPostCopy] = useState("");
  const [shots, setShots] = useState<VideoShotDraft[]>([
    { idx: 0, seconds: 4, description: "", onScreenText: "" },
    { idx: 1, seconds: 6, description: "", onScreenText: "" },
    { idx: 2, seconds: 4, description: "", onScreenText: "" },
  ]);

  const [voiceover, setVoiceover] = useState(true);
  const [voiceId, setVoiceId] = useState<string>(VOICES[0].id);
  const [music, setMusic] = useState(true);
  const [mode, setMode] = useState<"motion" | "ai_clips">("motion");
  const [costModalOpen, setCostModalOpen] = useState(false);

  const totalSeconds = useMemo(
    () => shots.reduce((sum, s) => sum + s.seconds, 0),
    [shots],
  );

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Film className="h-5 w-5" />}
        title="Create a brand first"
        hint="Video Studio uses your brand colours, fonts, and handle."
      />
    );
  }

  function addShot() {
    if (shots.length >= 6) return;
    setShots((prev) => [
      ...prev,
      { idx: prev.length, seconds: 4, description: "", onScreenText: "" },
    ]);
  }

  function removeShot(idx: number) {
    if (shots.length <= 1) return;
    setShots((prev) =>
      prev.filter((_, i) => i !== idx).map((s, i) => ({ ...s, idx: i })),
    );
  }

  function updateShot(idx: number, patch: Partial<VideoShotDraft>) {
    setShots((prev) =>
      prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    );
  }

  function handleStartStoryboard() {
    if (!topic.trim()) {
      notify("Enter a topic first.", "error");
      return;
    }
    startTransition(async () => {
      const res = await startStoryboard({
        brandId: selectedBrandId,
        videoType,
        topic: topic.trim(),
      });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Storyboard drafted", "success");
    });
  }

  function handleSaveStoryboard() {
    startTransition(async () => {
      const res = await updateStoryboard({
        postCopy,
        shots,
        voiceover,
        voiceId,
        music,
      });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Storyboard saved", "success");
    });
  }

  function handleVoicePreview() {
    notify("Voice preview is not connected yet", "error");
  }

  function handleGenerateClick() {
    if (mode === "ai_clips") {
      if (!aiClipsIncluded) {
        notify("AI clips are on the Pro plan", "error");
        return;
      }
      setCostModalOpen(true);
      return;
    }
    startTransition(async () => {
      const res = await generateVideo({
        mode: "motion",
        generationStrategy: "all_at_once",
      });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Rendering motion graphics…", "success");
    });
  }

  function handleConfirmAiVideo(strategy: "shot_by_shot" | "all_at_once") {
    startTransition(async () => {
      const res = await generateVideo({
        mode: "ai_clips",
        generationStrategy: strategy,
      });
      setCostModalOpen(false);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Generating AI video clips…", "success");
    });
  }

  function handleSaveToContent() {
    startTransition(async () => {
      const res = await saveVideoToContent("draft");
      if (!res.ok) notify(res.error.message, "error");
      else notify("Saved to content library", "success");
    });
  }

  return (
    <div className="space-y-6">
      {/* 1. Type picker & topic */}
      <Card className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-base font-bold text-foreground">
              1. Choose a video type
            </h2>
            <p className="text-xs text-muted-foreground">
              Pick a format, enter your topic, and generate a shot-by-shot storyboard.
            </p>
          </div>

          {brands.length > 1 && (
            <div className="w-full space-y-1 sm:max-w-xs">
              <label htmlFor="video-brand" className="text-xs font-semibold text-foreground">
                Brand
              </label>
              <select
                id="video-brand"
                value={selectedBrandId}
                onChange={(e) => setSelectedBrandId(e.target.value)}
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

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {VIDEO_TYPES.map((vt) => {
            const selected = videoType === vt.id;
            return (
              <button
                key={vt.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setVideoType(vt.id)}
                className={`flex min-h-[68px] items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  selected
                    ? "border-primary/60 bg-primary/10 text-foreground"
                    : "border-glass-border bg-panel/50 text-foreground hover:bg-panel/80"
                }`}
              >
                <div className="min-w-0">
                  <p className={`text-xs font-semibold ${selected ? "text-primary" : ""}`}>
                    {vt.label}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {vt.hint}
                  </p>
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

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="video-topic" className="text-xs font-semibold text-foreground">
              Topic
            </label>
            <input
              id="video-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. 30-second product tour of our scheduling engine"
              className={INPUT_CLASS}
            />
          </div>
          <Button
            type="button"
            loading={isPending}
            onClick={handleStartStoryboard}
            className="min-h-[40px]"
          >
            <Sparkles className="mr-1.5 h-4 w-4" />
            Draft storyboard
          </Button>
        </div>
      </Card>

      {/* 2. Storyboard editor */}
      <Card className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-foreground">
              2. Storyboard ({shots.length} shots)
            </h2>
            <p className="text-xs text-muted-foreground">
              Edit the post caption and 1 to 6 shots (4, 6, or 8 seconds each).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">
              <Clock className="mr-1 inline h-3 w-3" />
              Total length: {totalSeconds}s
            </Badge>
            <Button
              type="button"
              variant="ghost"
              disabled={shots.length >= 6}
              onClick={addShot}
              className="min-h-[36px]"
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add shot
            </Button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="video-copy" className="text-xs font-semibold text-foreground">
            Post copy
          </label>
          <textarea
            id="video-copy"
            rows={2}
            value={postCopy}
            onChange={(e) => setPostCopy(e.target.value)}
            placeholder="Caption to post alongside the video…"
            className="w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {shots.map((shot, idx) => (
            <div
              key={idx}
              className="space-y-2.5 rounded-xl border border-glass-border bg-panel/50 p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">
                  Shot {idx + 1}
                </span>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={`Shot ${idx + 1} duration`}
                    value={shot.seconds}
                    onChange={(e) =>
                      updateShot(idx, {
                        seconds: Number(e.target.value) as 4 | 6 | 8,
                      })
                    }
                    className="min-h-[32px] rounded-lg border border-glass-border bg-background/60 px-2 text-xs text-foreground"
                  >
                    <option value={4}>4s</option>
                    <option value={6}>6s</option>
                    <option value={8}>8s</option>
                  </select>
                  {shots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeShot(idx)}
                      aria-label={`Remove shot ${idx + 1}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <textarea
                rows={2}
                value={shot.description}
                onChange={(e) =>
                  updateShot(idx, { description: e.target.value })
                }
                placeholder="Visual description…"
                aria-label={`Shot ${idx + 1} visual description`}
                className="w-full rounded-lg border border-glass-border bg-background/60 px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />

              <input
                type="text"
                value={shot.onScreenText}
                onChange={(e) =>
                  updateShot(idx, { onScreenText: e.target.value })
                }
                placeholder="On-screen text"
                aria-label={`Shot ${idx + 1} on-screen text`}
                className="min-h-[36px] w-full rounded-lg border border-glass-border bg-background/60 px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>
          ))}
        </div>

        {/* 3. Audio */}
        <div className="grid grid-cols-1 gap-4 border-t border-glass-border pt-4 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-glass-border bg-panel/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                <Volume2 className="h-4 w-4 text-primary" />
                Voiceover
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={voiceover}
                onClick={() => setVoiceover((v) => !v)}
                className={`min-h-[32px] rounded-lg border px-3 text-xs font-semibold ${
                  voiceover
                    ? "border-primary/40 bg-primary/15 text-primary"
                    : "border-glass-border bg-background/60 text-muted-foreground"
                }`}
              >
                {voiceover ? "On" : "Off"}
              </button>
            </div>

            {voiceover && (
              <div className="flex gap-2">
                <select
                  aria-label="Voice"
                  value={voiceId}
                  onChange={(e) => setVoiceId(e.target.value)}
                  className={INPUT_CLASS}
                >
                  {VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleVoicePreview}
                  className="min-h-[40px] flex-shrink-0"
                >
                  <Play className="mr-1 h-3.5 w-3.5" />
                  Preview
                </Button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-glass-border bg-panel/50 p-4">
            <div className="flex items-center gap-2.5">
              <Music className="h-4 w-4 text-primary" />
              <div>
                <p className="text-xs font-semibold text-foreground">
                  Background music
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Subtle royalty-free track mixed under voiceover.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={music}
              onClick={() => setMusic((m) => !m)}
              className={`min-h-[32px] rounded-lg border px-3 text-xs font-semibold ${
                music
                  ? "border-primary/40 bg-primary/15 text-primary"
                  : "border-glass-border bg-background/60 text-muted-foreground"
              }`}
            >
              {music ? "On" : "Off"}
            </button>
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            loading={isPending}
            onClick={handleSaveStoryboard}
            className="min-h-[40px]"
          >
            <Save className="mr-1.5 h-4 w-4" />
            Save storyboard
          </Button>
        </div>
      </Card>

      {/* 4. Render mode & output */}
      <Card className="space-y-5 p-5 sm:p-6">
        <div>
          <h2 className="text-base font-bold text-foreground">
            3. Make the video
          </h2>
          <p className="text-xs text-muted-foreground">
            Choose free branded motion graphics or paid AI video clips.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            aria-pressed={mode === "motion"}
            onClick={() => setMode("motion")}
            className={`rounded-xl border p-4 text-left transition-colors ${
              mode === "motion"
                ? "border-primary/60 bg-primary/10"
                : "border-glass-border bg-panel/50 hover:bg-panel/80"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                Motion graphics
              </span>
              <Badge tone="green">Free</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Animated slides using your Carousel Studio brand look.
            </p>
          </button>

          <button
            type="button"
            aria-pressed={mode === "ai_clips"}
            onClick={() => setMode("ai_clips")}
            className={`rounded-xl border p-4 text-left transition-colors ${
              mode === "ai_clips"
                ? "border-primary/60 bg-primary/10"
                : "border-glass-border bg-panel/50 hover:bg-panel/80"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                AI video clips
              </span>
              {aiClipsIncluded ? (
                <Badge tone="blue">Paid (max $5)</Badge>
              ) : (
                <Badge tone="orange">
                  <Lock className="mr-1 inline h-3 w-3" />
                  AI clips are on the Pro plan
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Realistic AI-generated scenes per shot (max $5 per video).
            </p>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            loading={isPending}
            onClick={handleGenerateClick}
            className="min-h-[40px]"
          >
            <Sparkles className="mr-1.5 h-4 w-4" />
            {mode === "motion" ? "Render motion graphics" : "Generate AI clips"}
          </Button>

          <Button
            type="button"
            variant="ghost"
            disabled={!previewVideoUrl || isPending}
            onClick={handleSaveToContent}
            className="min-h-[40px]"
          >
            <BookmarkCheck className="mr-1.5 h-4 w-4" />
            Save to content
          </Button>
        </div>

        {shotProgress.length > 0 && (
          <div className="space-y-3 border-t border-glass-border pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-foreground">Shot progress</span>
              {overallSecondsLeft !== null && (
                <span className="text-muted-foreground">
                  About {overallSecondsLeft}s left overall
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {shotProgress.map((sp) => (
                <div
                  key={sp.idx}
                  className="space-y-1 rounded-xl border border-glass-border bg-panel/50 p-3 text-xs"
                >
                  <div className="flex justify-between">
                    <span className="font-medium text-foreground">
                      Shot {sp.idx + 1}
                    </span>
                    <span className="capitalize text-muted-foreground">
                      {sp.status}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-fill-tertiary">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${sp.percent}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {previewVideoUrl ? (
          <video
            src={previewVideoUrl}
            controls
            className="w-full max-w-xl rounded-2xl border border-glass-border"
          />
        ) : (
          <EmptyState
            icon={<Film className="h-5 w-5" />}
            title="No video rendered yet"
            hint="Draft your storyboard above and choose Motion graphics or AI video clips to render a preview."
          />
        )}
      </Card>

      <VideoCostModal
        open={costModalOpen}
        onClose={() => setCostModalOpen(false)}
        shotCount={shots.length}
        totalSeconds={totalSeconds}
        estimate={null}
        busy={isPending}
        onConfirm={handleConfirmAiVideo}
      />
    </div>
  );
}
