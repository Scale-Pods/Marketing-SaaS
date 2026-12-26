"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Coins, Image as ImageIcon, Layers, Sparkles, Target, TrendingUp, Type, Upload, X } from "lucide-react";
import { clsx } from "clsx";
import {
  CAROUSEL_SLIDES,
  ESTIMATED_CREDITS,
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
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { useToast } from "@/components/ui/Toast";
import { Chip } from "@/components/trend-alerts/Chip";
import { startStudioBriefAction } from "@/app/(app)/studio/actions";
import { uploadBrandFile } from "@/lib/client/upload";
import { StudioLookPicker } from "./StudioLookPicker";

type SourceKind = "topic" | "trend" | "strategy";

const SOURCES: { value: SourceKind; label: string; icon: typeof Type; hint: string }[] = [
  { value: "trend", label: "A live trend", icon: TrendingUp, hint: "Anchor the post on something actually happening right now." },
  { value: "strategy", label: "The strategy", icon: Target, hint: "Build a planned post from your strategy calendar." },
  { value: "topic", label: "My own topic", icon: Type, hint: "Write the subject yourself." },
];

const Label = ({ children }: { children: React.ReactNode }) => <div className="mb-2 text-xs font-semibold text-foreground">{children}</div>;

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
  /** Credits for one picture with each model; null when it has no price and cannot be used. */
  modelCredits: Record<string, number | null>;
  onBriefStarted: (studioJobId: string, jobId: string) => void;
}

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
  modelCredits,
  onBriefStarted,
}: StudioSetupFormProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const startSignal = initialSignalId ? signals.find((s) => s.id === initialSignalId) : undefined;
  const planned = initialPlanned ? strategies.find((s) => s.id === initialPlanned.strategyId) : undefined;
  const plannedItem = planned?.content_calendar?.[initialPlanned!.index];
  const plannedPlatform = STUDIO_PLATFORMS.find((p) => p === plannedItem?.platform.toLowerCase());

  const [sourceKind, setSourceKind] = useState<SourceKind>(planned ? "strategy" : startSignal ? "trend" : "topic");
  const [topic, setTopic] = useState(plannedItem?.title ?? startSignal?.topic ?? "");
  const [signalId, setSignalId] = useState(startSignal?.id ?? "");
  const [strategyId, setStrategyId] = useState(planned?.id ?? "");
  const [calendarIndex, setCalendarIndex] = useState<number>(planned ? initialPlanned!.index : 0);
  const [platform, setPlatform] = useState<StudioPlatformId>(plannedPlatform ?? "instagram");
  const [postType, setPostType] = useState<"single" | "carousel">("single");
  const [variantCount, setVariantCount] = useState(2);
  const [slideCount, setSlideCount] = useState<number>(CAROUSEL_SLIDES.default);
  const [styleId, setStyleId] = useState<string>(STUDIO_STYLES[0]?.id ?? "editorial-photo");
  const [model, setModel] = useState<string>(defaultModel);
  const [ratio, setRatio] = useState<StudioRatio>(plannedPlatform ? PLATFORM_DEFAULT_RATIO[plannedPlatform] : (STUDIO_STYLES[0]?.defaultRatio ?? PLATFORM_DEFAULT_RATIO.instagram));
  const [reference, setReference] = useState<{ key: string; preview: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const selectedModel = models.find((m) => m.id === model) ?? models[0];
  const allowedRatios = useMemo(() => STUDIO_RATIOS.filter((r) => (selectedModel?.aspectRatios ?? STUDIO_RATIOS).includes(r)), [selectedModel]);
  const maxVariants = Math.min(MAX_VARIANTS, selectedModel?.maxVariants ?? MAX_VARIANTS);
  const strategy = strategies.find((s) => s.id === strategyId) ?? null;
  const perPicture = modelCredits[model] ?? null;
  const pictures = postType === "carousel" ? slideCount : variantCount;
  const look = STUDIO_STYLES.find((s) => s.id === styleId);

  // A shape the chosen model cannot make is swapped for one it can; a reference it cannot use is dropped.
  useEffect(() => {
    if (!allowedRatios.includes(ratio)) setRatio(allowedRatios[0] ?? "1:1");
    if (!selectedModel?.acceptsReferenceImage) setReference(null);
    if (variantCount > maxVariants) setVariantCount(maxVariants);
  }, [allowedRatios, ratio, selectedModel, variantCount, maxVariants]);

  const prefer = (r: StudioRatio) => allowedRatios.includes(r) && setRatio(r);
  const pickPlatform = (p: StudioPlatformId) => {
    setPlatform(p);
    prefer(PLATFORM_DEFAULT_RATIO[p]);
  };
  const pickLook = (s: StudioStyle) => {
    setStyleId(s.id);
    prefer(s.defaultRatio);
  };

  function pickTrend(id: string) {
    setSignalId(id);
    const sig = signals.find((s) => s.id === id);
    if (sig) setTopic(sig.topic);
  }

  function pickPlanned(idx: number, from: Strategy | null = strategy) {
    setCalendarIndex(idx);
    const row = from?.content_calendar?.[idx];
    if (!row) return;
    setTopic(row.title);
    const p = STUDIO_PLATFORMS.find((x) => x === row.platform.toLowerCase());
    if (p) pickPlatform(p);
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const up = await uploadBrandFile("reference-image", file, selectedBrandId);
      setReference({ key: up.key, preview: URL.createObjectURL(file) });
    } catch (e) {
      notify(e instanceof Error ? e.message : "The upload did not finish.", "error");
    } finally {
      setUploading(false);
    }
  }

  const ready = Boolean(topic.trim()) && (sourceKind !== "trend" || Boolean(signalId)) && (sourceKind !== "strategy" || Boolean(strategyId)) && perPicture !== null;

  function writeBrief() {
    startTransition(async () => {
      const res = await startStudioBriefAction({
        brandId: selectedBrandId,
        topic: topic.trim(),
        platform,
        styleId,
        aspectRatio: ratio,
        model,
        postType,
        variantCount: postType === "single" ? variantCount : undefined,
        slideCount: postType === "carousel" ? slideCount : undefined,
        sourceKind,
        signalId: sourceKind === "trend" ? signalId : undefined,
        strategyId: sourceKind === "strategy" ? strategyId : undefined,
        calendarIndex: sourceKind === "strategy" ? calendarIndex : undefined,
        referenceMediaPath: reference?.key,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Writing the brief…", "success");
      onBriefStarted(res.data.studioJobId, res.data.jobId);
    });
  }

  const [ratioW, ratioH] = ratio.split(":").map(Number) as [number, number];

  return (
    <div className="space-y-5">
      <Card className="space-y-3 p-5">
        {brands.length > 1 && (
          <label className="block max-w-xs space-y-1.5 text-xs font-semibold text-foreground">
            Brand
            <select value={selectedBrandId} onChange={(e) => onBrandChange(e.target.value)} className="input w-full font-normal">
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div>
          <Label>What is this post about?</Label>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((s) => (
              <Chip key={s.value} active={sourceKind === s.value} onClick={() => setSourceKind(s.value)}>
                <span className="flex items-center gap-1.5">
                  <s.icon className="h-3.5 w-3.5" /> {s.label}
                </span>
              </Chip>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{SOURCES.find((s) => s.value === sourceKind)?.hint}</p>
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
                  pickPlanned(0, strategies.find((s) => s.id === e.target.value) ?? null);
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
                <select aria-label="Planned post" value={calendarIndex} onChange={(e) => pickPlanned(Number(e.target.value))} className="input w-full">
                  {(strategy.content_calendar ?? []).map((row, idx) => (
                    <option key={idx} value={idx}>
                      {row.scheduled_date ?? `Post ${idx + 1}`} · {row.platform}: {row.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ))}

        <label className="block space-y-1.5 text-xs font-semibold text-foreground">
          Topic
          <textarea
            id="studio-topic"
            rows={2}
            maxLength={1000}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Why small teams lose five hours a week to scheduling"
            className="input w-full font-normal"
          />
        </label>
      </Card>

      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold text-foreground">Look</h3>
          <span className="text-xs text-muted-foreground">{look?.bestFor}</span>
        </div>
        <p className="text-xs text-muted-foreground">The art direction, not the subject: it decides whether the image reads as a photograph, a poster or a render.</p>
        <StudioLookPicker value={styleId} onChange={pickLook} />
      </Card>

      <Card className="space-y-5 p-5">
        <div>
          <Label>Post type</Label>
          <div className="flex flex-wrap gap-2">
            <Chip active={postType === "single"} onClick={() => setPostType("single")}>
              <span className="flex items-center gap-1.5">
                <ImageIcon className="h-3.5 w-3.5" /> Single image
              </span>
            </Chip>
            <Chip active={postType === "carousel"} onClick={() => setPostType("carousel")}>
              <span className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" /> Carousel
              </span>
            </Chip>
          </div>
          {postType === "carousel" && <p className="mt-2 text-xs text-muted-foreground">One picture per slide. A slide you do not like can be redone on its own.</p>}
        </div>

        <div>
          <Label>Platform</Label>
          <div className="flex flex-wrap gap-2">
            {STUDIO_PLATFORMS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={platform === p}
                onClick={() => pickPlatform(p)}
                className={clsx("rounded-full border-2 p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", platform === p ? "border-primary" : "border-border")}
              >
                <PlatformBadge platform={p} />
              </button>
            ))}
          </div>
        </div>

        <div>
          <Label>Shape</Label>
          <div className="flex flex-wrap items-center gap-2">
            {allowedRatios.map((r) => (
              <Chip key={r} active={ratio === r} onClick={() => setRatio(r)}>
                {r}
              </Chip>
            ))}
            <span aria-hidden className="ml-1 rounded border border-border bg-fill-secondary" style={{ width: (26 * ratioW) / ratioH, height: 26 }} />
          </div>
        </div>

        <div>
          <Label>Model</Label>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
            {models.map((m) => {
              const credits = modelCredits[m.id] ?? null;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={credits === null}
                  aria-pressed={model === m.id}
                  onClick={() => setModel(m.id)}
                  className={clsx("rounded-xl border-2 px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45", model === m.id ? "border-primary bg-fill-secondary" : "border-border bg-fill-tertiary")}
                >
                  <div className="text-xs font-semibold text-foreground">{m.label}</div>
                  <div className="mt-1 text-[11px] font-semibold text-primary">{credits === null ? "Not available yet" : `About ${credits} ${credits === 1 ? "credit" : "credits"} a picture`}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">{postType === "carousel" ? "How many slides" : "How many options"}</h3>
            {perPicture !== null && (
              <span className="text-xs font-semibold text-primary">
                About {perPicture * pictures} credits for {pictures} {postType === "carousel" ? (pictures === 1 ? "slide" : "slides") : pictures === 1 ? "image" : "images"}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {postType === "carousel"
              ? Array.from({ length: CAROUSEL_SLIDES.max - CAROUSEL_SLIDES.min + 1 }, (_, i) => CAROUSEL_SLIDES.min + i).map((n) => (
                  <Chip key={n} active={slideCount === n} onClick={() => setSlideCount(n)}>
                    {n}
                  </Chip>
                ))
              : Array.from({ length: maxVariants }, (_, i) => i + 1).map((n) => (
                  <Chip key={n} active={variantCount === n} onClick={() => setVariantCount(n)}>
                    {n}
                  </Chip>
                ))}
          </div>
        </div>

        {selectedModel?.acceptsReferenceImage && (
          <div>
            <Label>Reference image (optional)</Label>
            {reference ? (
              <div className="relative h-24 w-24">
                <img src={reference.preview} alt="Reference" className="h-24 w-24 rounded-lg object-cover" />
                <button type="button" onClick={() => setReference(null)} aria-label="Remove reference image" className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-white">
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <label className="btn-ghost inline-flex cursor-pointer items-center gap-1.5 text-xs">
                <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : "Upload a reference"}
                <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={(e) => void upload(e.target.files?.[0])} className="sr-only" />
              </label>
            )}
            <p className="mt-1.5 text-xs text-muted-foreground">The picture copies this image's look, not its content.</p>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Coins className="h-3.5 w-3.5 text-primary" /> Writing the brief costs about {ESTIMATED_CREDITS["studio.brief"]} credit. No pictures are made yet.
        </span>
        <Button onClick={writeBrief} loading={isPending} disabled={!ready || uploading} className="min-h-[40px]">
          <Sparkles className="mr-1.5 h-4 w-4" /> Write the brief
        </Button>
      </div>
    </div>
  );
}
