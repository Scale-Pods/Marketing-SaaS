"use client";

import { useMemo, useState, useTransition } from "react";
import { Coins, Sparkles } from "lucide-react";
import {
  CAROUSEL_SLIDES,
  MAX_VARIANTS,
  PLATFORM_DEFAULT_RATIO,
  STUDIO_PLATFORMS,
  STUDIO_RATIOS,
  STUDIO_STYLES,
  type StudioPlatformId,
  type StudioRatio,
  type StudioStyle,
} from "@growth-os/shared";
import type { ModelInfo } from "@growth-os/ai";
import type { Brand, Strategy, TrendSignal } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { startStudioBriefAction } from "@/app/studio/actions";
import { StudioLookPicker } from "./StudioLookPicker";

interface StudioSetupFormProps {
  brands: Brand[];
  selectedBrandId: string;
  onBrandChange: (brandId: string) => void;
  signals: TrendSignal[];
  /** A trend picked on the Trends screen. */
  initialSignalId?: string | null;
  /** A planned post picked on the Strategy screen. */
  initialPlanned?: { strategyId: string; index: number } | null;
  strategies: Strategy[];
  models: ModelInfo[];
  defaultModel: string;
  disabled?: boolean;
  onBriefStarted: (studioJobId: string, jobId: string) => void;
}

const INPUT_CLASS = "input w-full";

const PLATFORM_LABEL: Record<StudioPlatformId, string> = {
  instagram: "Instagram",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  x: "X",
  youtube: "YouTube",
};

export function StudioSetupForm({
  brands,
  selectedBrandId,
  onBrandChange,
  signals,
  initialSignalId,
  initialPlanned,
  strategies,
  models,
  defaultModel,
  disabled,
  onBriefStarted,
}: StudioSetupFormProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const startSignal = initialSignalId ? signals.find((s) => s.id === initialSignalId) : undefined;
  const planned = initialPlanned ? strategies.find((s) => s.id === initialPlanned.strategyId) : undefined;
  const plannedItem = planned?.content_calendar?.[initialPlanned!.index];
  const plannedPlatform = STUDIO_PLATFORMS.find((p) => p === plannedItem?.platform.toLowerCase());
  const [sourceKind, setSourceKind] = useState<"topic" | "trend" | "strategy">(planned ? "strategy" : startSignal ? "trend" : "topic");
  const [topic, setTopic] = useState(plannedItem?.title ?? startSignal?.topic ?? "");
  const [signalId, setSignalId] = useState(startSignal?.id ?? "");
  const [strategyId, setStrategyId] = useState(planned?.id ?? "");
  const [calendarIndex, setCalendarIndex] = useState<number>(planned ? initialPlanned!.index : 0);

  const [platform, setPlatform] = useState<StudioPlatformId>(plannedPlatform ?? "instagram");
  const [postType, setPostType] = useState<"single" | "carousel">("single");
  const [variantCount, setVariantCount] = useState<number>(1);
  const [slideCount, setSlideCount] = useState<number>(CAROUSEL_SLIDES.default);
  const [styleId, setStyleId] = useState<string>(STUDIO_STYLES[0]?.id ?? "editorial-photo");
  const [model, setModel] = useState<string>(defaultModel);
  const [aspectRatio, setAspectRatio] = useState<StudioRatio>(
    plannedPlatform ? PLATFORM_DEFAULT_RATIO[plannedPlatform] : (STUDIO_STYLES[0]?.defaultRatio ?? PLATFORM_DEFAULT_RATIO.instagram),
  );

  const selectedModel = useMemo(
    () => models.find((m) => m.id === model) ?? models[0],
    [models, model],
  );

  const allowedRatios = useMemo(() => {
    const raw = selectedModel?.aspectRatios ?? [...STUDIO_RATIOS];
    return STUDIO_RATIOS.filter((r) => raw.includes(r));
  }, [selectedModel]);

  const activeStrategy = useMemo(
    () => strategies.find((s) => s.id === strategyId) ?? null,
    [strategies, strategyId],
  );

  function handlePlatformChange(next: StudioPlatformId) {
    setPlatform(next);
    const preferred = PLATFORM_DEFAULT_RATIO[next];
    if (allowedRatios.includes(preferred)) {
      setAspectRatio(preferred);
    }
  }

  function handleLookChange(style: StudioStyle) {
    setStyleId(style.id);
    if (allowedRatios.includes(style.defaultRatio)) {
      setAspectRatio(style.defaultRatio);
    }
  }

  function handleModelChange(nextModelId: string) {
    setModel(nextModelId);
    const nextModel = models.find((m) => m.id === nextModelId);
    const ratios = nextModel?.aspectRatios ?? [...STUDIO_RATIOS];
    if (!ratios.includes(aspectRatio)) {
      setAspectRatio((ratios[0] as StudioRatio) ?? "1:1");
    }
  }

  function handleSignalSelect(id: string) {
    setSignalId(id);
    const sig = signals.find((s) => s.id === id);
    if (sig && !topic.trim()) {
      setTopic(sig.topic);
    }
  }

  function handleCalendarSelect(idx: number) {
    setCalendarIndex(idx);
    const row = activeStrategy?.content_calendar?.[idx];
    if (row) {
      setTopic(row.title);
      const p = row.platform.toLowerCase() as StudioPlatformId;
      if ((STUDIO_PLATFORMS as readonly string[]).includes(p)) {
        handlePlatformChange(p);
      }
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrandId) return;
    if (!topic.trim()) {
      notify("Enter a topic for this post.", "error");
      return;
    }
    if (sourceKind === "trend" && !signalId) {
      notify("Pick a trend signal.", "error");
      return;
    }
    if (sourceKind === "strategy" && !strategyId) {
      notify("Pick a strategy and calendar item.", "error");
      return;
    }

    startTransition(async () => {
      const res = await startStudioBriefAction({
        brandId: selectedBrandId,
        topic: topic.trim(),
        platform,
        styleId,
        aspectRatio,
        model,
        postType,
        variantCount: postType === "single" ? variantCount : undefined,
        slideCount: postType === "carousel" ? slideCount : undefined,
        sourceKind,
        signalId: sourceKind === "trend" ? signalId : undefined,
        strategyId: sourceKind === "strategy" ? strategyId : undefined,
        calendarIndex: sourceKind === "strategy" ? calendarIndex : undefined,
      });

      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }

      notify("Writing brief…", "success");
      onBriefStarted(res.data.studioJobId, res.data.jobId);
    });
  }

  const formDisabled = Boolean(disabled) || isPending;

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex items-start gap-3.5 pb-2">
        <div className="panel flex h-11 w-11 flex-shrink-0 items-center justify-center !p-0 text-primary">
          <Sparkles className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            Set up your post
          </h2>
          <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
            Pick a topic, platform, look, and model. We write the caption and prompt first so you can review before making pictures.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="studio-brand" className="text-xs font-semibold text-foreground">
              Brand
            </label>
            <select
              id="studio-brand"
              value={selectedBrandId}
              disabled={formDisabled}
              onChange={(e) => onBrandChange(e.target.value)}
              className={INPUT_CLASS}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="studio-source" className="text-xs font-semibold text-foreground">
              Where the idea comes from
            </label>
            <select
              id="studio-source"
              value={sourceKind}
              disabled={formDisabled}
              onChange={(e) =>
                setSourceKind(e.target.value as "topic" | "trend" | "strategy")
              }
              className={INPUT_CLASS}
            >
              <option value="topic">My own topic</option>
              <option value="trend">A trend</option>
              <option value="strategy">A strategy item</option>
            </select>
          </div>
        </div>

        {sourceKind === "trend" && (
          <div className="space-y-1.5">
            <label htmlFor="studio-signal" className="text-xs font-semibold text-foreground">
              Trend signal
            </label>
            {signals.length === 0 ? (
              <p className="panel !p-3 text-xs text-muted-foreground">
                No trend signals found for this brand yet. Run a scan on the Trends page or switch to &ldquo;My own topic&rdquo;.
              </p>
            ) : (
              <select
                id="studio-signal"
                value={signalId}
                disabled={formDisabled}
                onChange={(e) => handleSignalSelect(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Choose a trend…</option>
                {signals.map((sig) => (
                  <option key={sig.id} value={sig.id}>
                    [{sig.source}] {sig.topic} ({sig.relevance_score}%)
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {sourceKind === "strategy" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="studio-strategy" className="text-xs font-semibold text-foreground">
                Strategy
              </label>
              {strategies.length === 0 ? (
                <p className="panel !p-3 text-xs text-muted-foreground">
                  No completed or approved strategy for this brand yet.
                </p>
              ) : (
                <select
                  id="studio-strategy"
                  value={strategyId}
                  disabled={formDisabled}
                  onChange={(e) => {
                    setStrategyId(e.target.value);
                    setCalendarIndex(0);
                  }}
                  className={INPUT_CLASS}
                >
                  <option value="">Choose a strategy…</option>
                  {strategies.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.scope.toUpperCase()} ({s.status})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {activeStrategy && (
              <div className="space-y-1.5">
                <label htmlFor="studio-calendar-row" className="text-xs font-semibold text-foreground">
                  Calendar item
                </label>
                <select
                  id="studio-calendar-row"
                  value={calendarIndex}
                  disabled={formDisabled}
                  onChange={(e) => handleCalendarSelect(Number(e.target.value))}
                  className={INPUT_CLASS}
                >
                  {(activeStrategy.content_calendar ?? []).map((row, idx) => (
                    <option key={`${row.title}-${idx}`} value={idx}>
                      {row.scheduled_date ?? `Item ${idx + 1}`} · {row.platform}: {row.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="studio-topic" className="text-xs font-semibold text-foreground">
            Topic <span className="text-destructive">*</span>
          </label>
          <textarea
            id="studio-topic"
            rows={2}
            maxLength={1000}
            required
            disabled={formDisabled}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="What is this post about?"
            className="input w-full"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="studio-platform" className="text-xs font-semibold text-foreground">
              Platform
            </label>
            <select
              id="studio-platform"
              value={platform}
              disabled={formDisabled}
              onChange={(e) => handlePlatformChange(e.target.value as StudioPlatformId)}
              className={INPUT_CLASS}
            >
              {STUDIO_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="studio-post-type" className="text-xs font-semibold text-foreground">
              Post type
            </label>
            <select
              id="studio-post-type"
              value={postType}
              disabled={formDisabled}
              onChange={(e) => setPostType(e.target.value as "single" | "carousel")}
              className={INPUT_CLASS}
            >
              <option value="single">Single image</option>
              <option value="carousel">Carousel</option>
            </select>
          </div>

          {postType === "single" ? (
            <div className="space-y-1.5">
              <label htmlFor="studio-variants" className="text-xs font-semibold text-foreground">
                Versions (1–{MAX_VARIANTS})
              </label>
              <input
                id="studio-variants"
                type="number"
                min={1}
                max={MAX_VARIANTS}
                disabled={formDisabled}
                value={variantCount}
                onChange={(e) =>
                  setVariantCount(
                    Math.min(MAX_VARIANTS, Math.max(1, Number(e.target.value) || 1)),
                  )
                }
                className={INPUT_CLASS}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor="studio-slides" className="text-xs font-semibold text-foreground">
                Slides ({CAROUSEL_SLIDES.min}–{CAROUSEL_SLIDES.max})
              </label>
              <input
                id="studio-slides"
                type="number"
                min={CAROUSEL_SLIDES.min}
                max={CAROUSEL_SLIDES.max}
                disabled={formDisabled}
                value={slideCount}
                onChange={(e) =>
                  setSlideCount(
                    Math.min(
                      CAROUSEL_SLIDES.max,
                      Math.max(CAROUSEL_SLIDES.min, Number(e.target.value) || CAROUSEL_SLIDES.default),
                    ),
                  )
                }
                className={INPUT_CLASS}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="studio-model" className="text-xs font-semibold text-foreground">
              Image model
            </label>
            <select
              id="studio-model"
              value={model}
              disabled={formDisabled}
              onChange={(e) => handleModelChange(e.target.value)}
              className={INPUT_CLASS}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5 sm:max-w-xs">
          <label htmlFor="studio-ratio" className="text-xs font-semibold text-foreground">
            Aspect ratio
          </label>
          <select
            id="studio-ratio"
            value={aspectRatio}
            disabled={formDisabled}
            onChange={(e) => setAspectRatio(e.target.value as StudioRatio)}
            className={INPUT_CLASS}
          >
            {allowedRatios.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-semibold text-foreground">Look</span>
          <StudioLookPicker
            value={styleId}
            onChange={handleLookChange}
            disabled={formDisabled}
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <span className="panel inline-flex items-center gap-1.5 !rounded-full !p-0 px-3 py-1.5 text-xs font-medium text-primary">
            <Coins className="h-3.5 w-3.5" />
            Writing the brief costs about 1 credit
          </span>
          <Button type="submit" loading={isPending} disabled={formDisabled} className="min-h-[40px]">
            <Sparkles className="mr-1.5 h-4 w-4" />
            Write brief
          </Button>
        </div>
      </form>
    </Card>
  );
}
