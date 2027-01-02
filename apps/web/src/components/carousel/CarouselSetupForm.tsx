"use client";

import { useState, useTransition } from "react";
import { Sparkles, Target, TrendingUp, Type } from "lucide-react";
import {
  CAROUSEL_RATIOS,
  CAROUSEL_SLIDE_LIMITS,
  ESTIMATED_CREDITS,
  STUDIO_PLATFORMS,
  type CarouselRatio,
  type StudioPlatformId, creditsText,
} from "@growth-os/shared";
import type { Brand, CalendarItem, Strategy, TrendSignal } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { PlatformTicks, platformsProblem } from "@/components/posts/PlatformTicks";
import { Chip } from "@/components/trend-alerts/Chip";
import type { PlannedPick } from "@/lib/planned-post";
import { startCarouselOutlineAction } from "@/app/(app)/carousel-studio/actions";

type SourceKind = "topic" | "trend" | "strategy";

const SOURCES: { value: SourceKind; label: string; icon: typeof Type }[] = [
  { value: "topic", label: "My own topic", icon: Type },
  { value: "trend", label: "A live trend", icon: TrendingUp },
  { value: "strategy", label: "The strategy", icon: Target },
];

const SLIDE_COUNTS = Array.from({ length: CAROUSEL_SLIDE_LIMITS.max - CAROUSEL_SLIDE_LIMITS.min + 1 }, (_, i) => CAROUSEL_SLIDE_LIMITS.min + i);

interface CarouselSetupFormProps {
  brands: Brand[];
  selectedBrandId: string;
  onBrandChange: (brandId: string) => void;
  signals: TrendSignal[];
  strategies: Strategy[];
  /** A planned post picked on the Strategy screen. */
  initialPlanned: PlannedPick | null;
  onOutlineStarted: (carouselJobId: string, jobId: string) => void;
}

/** The "New carousel" panel: what it is about, a few choices, and one button that drafts the slides. */
export function CarouselSetupForm({ brands, selectedBrandId, onBrandChange, signals, strategies, initialPlanned, onOutlineStarted }: CarouselSetupFormProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const plannedItem = initialPlanned?.post;
  const plannedPlatform = STUDIO_PLATFORMS.find((p) => p === plannedItem?.platform.toLowerCase());

  const [sourceKind, setSourceKind] = useState<SourceKind>(plannedItem ? "strategy" : "topic");
  const [topic, setTopic] = useState(plannedItem?.title ?? "");
  const [signalId, setSignalId] = useState("");
  const [strategyId, setStrategyId] = useState(initialPlanned?.strategyId ?? "");
  const [planPostId, setPlanPostId] = useState(plannedItem?.id ?? "");
  const [platforms, setPlatforms] = useState<StudioPlatformId[]>([plannedPlatform ?? "instagram"]);
  const [aspectRatio, setAspectRatio] = useState<CarouselRatio>("4:5");
  const [slideCount, setSlideCount] = useState<number>(CAROUSEL_SLIDE_LIMITS.default);

  const strategy = strategies.find((s) => s.id === strategyId) ?? null;
  const planned = STUDIO_PLATFORMS.find((p) => p === strategy?.content_calendar?.find((x) => x.id === planPostId)?.platform.toLowerCase()) ?? (sourceKind === "strategy" ? plannedPlatform : undefined);

  function pickTrend(id: string) {
    setSignalId(id);
    const sig = signals.find((s) => s.id === id);
    if (sig) setTopic(sig.topic);
  }

  function pickPlanned(row: CalendarItem | undefined) {
    setPlanPostId(row?.id ?? "");
    if (!row) return;
    setTopic(row.title);
    const p = STUDIO_PLATFORMS.find((x) => x === row.platform.toLowerCase());
    if (p) setPlatforms([p, ...platforms.filter((x) => x !== p && platforms.length > 1)]);
  }

  const ready = Boolean(topic.trim()) && (sourceKind !== "trend" || Boolean(signalId)) && (sourceKind !== "strategy" || Boolean(planPostId)) && !platformsProblem(platforms, "slides", slideCount, planned);

  function draft() {
    startTransition(async () => {
      const res = await startCarouselOutlineAction({
        brandId: selectedBrandId,
        topic: topic.trim(),
        platform: platforms[0]!,
        also: platforms.slice(1),
        aspectRatio,
        slideCount,
        sourceKind,
        signalId: sourceKind === "trend" ? signalId : undefined,
        planPostId: sourceKind === "strategy" ? planPostId : undefined,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setTopic("");
      notify("Drafting your slides…", "success");
      onOutlineStarted(res.data.carouselJobId, res.data.jobId);
    });
  }

  const row = "flex flex-wrap items-center gap-2";
  const label = "w-16 shrink-0 text-xs font-semibold text-foreground";

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">New carousel</h2>
        {brands.length > 1 && (
          <select aria-label="Brand" value={selectedBrandId} onChange={(e) => onBrandChange(e.target.value)} className="input !min-h-[36px] !w-auto !py-1 text-xs">
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className={row}>
        {SOURCES.map((s) => (
          <Chip key={s.value} active={sourceKind === s.value} onClick={() => setSourceKind(s.value)}>
            <span className="flex items-center gap-1.5">
              <s.icon className="h-3.5 w-3.5" /> {s.label}
            </span>
          </Chip>
        ))}
      </div>

      {sourceKind === "trend" &&
        (signals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No trends in the last 30 days. Run a scan on the Trends page first.</p>
        ) : (
          <select aria-label="Trend" value={signalId} onChange={(e) => pickTrend(e.target.value)} className="input w-full">
            <option value="">Pick a trend…</option>
            {signals.map((s) => (
              <option key={s.id} value={s.id}>
                {s.source} · {s.topic.slice(0, 90)}
              </option>
            ))}
          </select>
        ))}

      {sourceKind === "strategy" &&
        (strategies.length === 0 ? (
          <p className="text-sm text-muted-foreground">No finished strategy for this brand yet. Generate one on the Strategy page.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              aria-label="Strategy"
              value={strategyId}
              onChange={(e) => {
                setStrategyId(e.target.value);
                pickPlanned(strategies.find((s) => s.id === e.target.value)?.content_calendar?.[0]);
              }}
              className="input w-full"
            >
              <option value="">Choose a strategy…</option>
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.scope} plan ({s.status === "approved" ? "approved" : "not approved"}), {s.created_at.slice(0, 10)}
                </option>
              ))}
            </select>
            {strategy && (
              <select aria-label="Planned post" value={planPostId} onChange={(e) => pickPlanned(strategy.content_calendar?.find((p) => p.id === e.target.value))} className="input w-full">
                {(strategy.content_calendar ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.scheduled_date ?? "Any day"} · {item.platform}: {item.title}
                  </option>
                ))}
              </select>
            )}
          </div>
        ))}

      <textarea
        id="carousel-topic"
        aria-label="Topic"
        rows={2}
        maxLength={1000}
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="Topic, e.g. Why manual CRM entry is finished"
        className="input w-full"
      />

      <div className="flex flex-wrap items-start gap-2">
        <span className={`${label} pt-2`}>Platforms</span>
        <PlatformTicks value={platforms} onChange={setPlatforms} kind="slides" count={slideCount} planned={planned} />
      </div>
      <div className={row}>
        <span className={label}>Shape</span>
        {CAROUSEL_RATIOS.map((r) => (
          <Chip key={r} active={aspectRatio === r} onClick={() => setAspectRatio(r)}>
            {r === "4:5" ? "4:5 portrait" : "1:1 square"}
          </Chip>
        ))}
      </div>
      <div className={row}>
        <span className={label}>Slides</span>
        {SLIDE_COUNTS.map((n) => (
          <Chip key={n} active={slideCount === n} onClick={() => setSlideCount(n)}>
            {n}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="text-xs text-muted-foreground">Drafting costs about {creditsText(ESTIMATED_CREDITS["carousel.outline"] ?? 1)}. Rendering is free.</span>
        <Button onClick={draft} loading={isPending} disabled={!ready} className="min-h-[40px]">
          <Sparkles className="mr-1.5 h-4 w-4" /> Draft outline
        </Button>
      </div>
    </Card>
  );
}
