"use client";

import { useMemo, useState, useTransition } from "react";
import { Clapperboard, Coins, Sparkles } from "lucide-react";
import {
  CAROUSEL_RATIOS,
  CAROUSEL_SLIDE_LIMITS,
  STUDIO_PLATFORMS,
  type CarouselRatio,
  type StudioPlatformId,
} from "@growth-os/shared";
import type { Brand, Strategy, TrendSignal } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { startCarouselOutlineAction } from "@/app/carousel-studio/actions";

interface CarouselSetupFormProps {
  brands: Brand[];
  selectedBrandId: string;
  onBrandChange: (brandId: string) => void;
  signals: TrendSignal[];
  strategies: Strategy[];
  disabled?: boolean;
  onOutlineStarted: (carouselJobId: string, jobId: string) => void;
}

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

const PLATFORM_LABEL: Record<StudioPlatformId, string> = {
  instagram: "Instagram",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  x: "X",
  youtube: "YouTube",
};

export function CarouselSetupForm({
  brands,
  selectedBrandId,
  onBrandChange,
  signals,
  strategies,
  disabled,
  onOutlineStarted,
}: CarouselSetupFormProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [sourceKind, setSourceKind] = useState<"topic" | "trend" | "strategy">("topic");
  const [topic, setTopic] = useState("");
  const [signalId, setSignalId] = useState("");
  const [strategyId, setStrategyId] = useState("");
  const [calendarIndex, setCalendarIndex] = useState(0);

  const [platform, setPlatform] = useState<StudioPlatformId>("instagram");
  const [aspectRatio, setAspectRatio] = useState<CarouselRatio>("4:5");
  const [slideCount, setSlideCount] = useState<number>(CAROUSEL_SLIDE_LIMITS.default);

  const activeStrategy = useMemo(
    () => strategies.find((s) => s.id === strategyId) ?? null,
    [strategies, strategyId],
  );

  function handleSignalSelect(id: string) {
    setSignalId(id);
    const sig = signals.find((s) => s.id === id);
    if (sig && !topic.trim()) setTopic(sig.topic);
  }

  function handleCalendarSelect(idx: number) {
    setCalendarIndex(idx);
    const row = activeStrategy?.content_calendar?.[idx];
    if (row) {
      setTopic(row.title);
      const p = row.platform.toLowerCase() as StudioPlatformId;
      if ((STUDIO_PLATFORMS as readonly string[]).includes(p)) {
        setPlatform(p);
      }
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrandId) return;
    if (!topic.trim()) {
      notify("Enter a topic for this carousel.", "error");
      return;
    }
    if (sourceKind === "trend" && !signalId) {
      notify("Choose a trend signal.", "error");
      return;
    }
    if (sourceKind === "strategy" && !strategyId) {
      notify("Choose a strategy and calendar item.", "error");
      return;
    }

    startTransition(async () => {
      const res = await startCarouselOutlineAction({
        brandId: selectedBrandId,
        topic: topic.trim(),
        platform,
        aspectRatio,
        slideCount,
        sourceKind,
        signalId: sourceKind === "trend" ? signalId : undefined,
        strategyId: sourceKind === "strategy" ? strategyId : undefined,
        calendarIndex: sourceKind === "strategy" ? calendarIndex : undefined,
      });

      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }

      notify("Writing carousel slides…", "success");
      onOutlineStarted(res.data.carouselJobId, res.data.jobId);
    });
  }

  const busy = Boolean(disabled) || isPending;

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex items-start gap-3.5 border-b border-border/50 pb-4">
        <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary shadow-inner">
          <Clapperboard className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold tracking-tight text-foreground">
            Set up your carousel
          </h2>
          <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
            Draft branded, swipeable slides in your brand&apos;s colours, logo, and handle.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="carousel-brand" className="text-xs font-semibold text-foreground">
              Brand
            </label>
            <select
              id="carousel-brand"
              value={selectedBrandId}
              disabled={busy}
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
            <label htmlFor="carousel-source" className="text-xs font-semibold text-foreground">
              Where the idea comes from
            </label>
            <select
              id="carousel-source"
              value={sourceKind}
              disabled={busy}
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
            <label htmlFor="carousel-signal" className="text-xs font-semibold text-foreground">
              Trend signal
            </label>
            {signals.length === 0 ? (
              <p className="rounded-xl border border-border/60 bg-fill-tertiary px-3 py-2 text-xs text-muted-foreground">
                No trend signals found for this brand yet. Run a scan on Trends or enter your own topic.
              </p>
            ) : (
              <select
                id="carousel-signal"
                value={signalId}
                disabled={busy}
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
              <label htmlFor="carousel-strategy" className="text-xs font-semibold text-foreground">
                Strategy
              </label>
              {strategies.length === 0 ? (
                <p className="rounded-xl border border-border/60 bg-fill-tertiary px-3 py-2 text-xs text-muted-foreground">
                  No completed or approved strategy for this brand yet.
                </p>
              ) : (
                <select
                  id="carousel-strategy"
                  value={strategyId}
                  disabled={busy}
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
                <label htmlFor="carousel-calendar-row" className="text-xs font-semibold text-foreground">
                  Calendar item
                </label>
                <select
                  id="carousel-calendar-row"
                  value={calendarIndex}
                  disabled={busy}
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
          <label htmlFor="carousel-topic" className="text-xs font-semibold text-foreground">
            Topic <span className="text-destructive">*</span>
          </label>
          <textarea
            id="carousel-topic"
            rows={2}
            maxLength={1000}
            required
            disabled={busy}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. 5 ways B2B teams waste ad spend (and how to fix it)"
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label htmlFor="carousel-platform" className="text-xs font-semibold text-foreground">
              Platform
            </label>
            <select
              id="carousel-platform"
              value={platform}
              disabled={busy}
              onChange={(e) => setPlatform(e.target.value as StudioPlatformId)}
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
            <label htmlFor="carousel-ratio" className="text-xs font-semibold text-foreground">
              Shape
            </label>
            <select
              id="carousel-ratio"
              value={aspectRatio}
              disabled={busy}
              onChange={(e) => setAspectRatio(e.target.value as CarouselRatio)}
              className={INPUT_CLASS}
            >
              {CAROUSEL_RATIOS.map((r) => (
                <option key={r} value={r}>
                  {r === "4:5" ? "4:5 (Portrait — Instagram & LinkedIn)" : "1:1 (Square)"}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="carousel-slide-count" className="text-xs font-semibold text-foreground">
              Number of slides ({CAROUSEL_SLIDE_LIMITS.min}–{CAROUSEL_SLIDE_LIMITS.max})
            </label>
            <input
              id="carousel-slide-count"
              type="number"
              min={CAROUSEL_SLIDE_LIMITS.min}
              max={CAROUSEL_SLIDE_LIMITS.max}
              disabled={busy}
              value={slideCount}
              onChange={(e) =>
                setSlideCount(
                  Math.min(
                    CAROUSEL_SLIDE_LIMITS.max,
                    Math.max(
                      CAROUSEL_SLIDE_LIMITS.min,
                      Number(e.target.value) || CAROUSEL_SLIDE_LIMITS.default,
                    ),
                  ),
                )
              }
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border/60 pt-4">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">
            <Coins className="h-3.5 w-3.5" />
            Writing the slides costs about 1 credit
          </span>
          <Button type="submit" loading={isPending} disabled={busy} className="min-h-[40px]">
            <Sparkles className="mr-1.5 h-4 w-4" />
            Write slides
          </Button>
        </div>
      </form>
    </Card>
  );
}
