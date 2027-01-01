"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Coins, Image as ImageIcon, Layers, Sparkles, Target, TrendingUp, Type } from "lucide-react";
import { clsx } from "clsx";
import {
  CAROUSEL_SLIDES,
  ESTIMATED_CREDITS,
  MAX_VARIANTS,
  OWN_LOOK_ID,
  PLATFORM_LIMITS,
  STUDIO_PLATFORMS,
  STUDIO_RATIOS,
  getStudioStyle,
  shapeFor,
  versionShape,
  type StudioPlatformId,
  type StudioRatio,
} from "@growth-os/shared";
import type { ModelInfo } from "@growth-os/ai";
import type { Brand, CalendarItem, Strategy, TrendSignal } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { PlatformTicks, platformsProblem } from "@/components/posts/PlatformTicks";
import { Chip } from "@/components/trend-alerts/Chip";
import { startStudioBriefAction } from "@/app/(app)/studio/actions";
import type { PlannedPick } from "@/lib/planned-post";
import { LookCard, type LookChoice, type SavedLook } from "./LookCard";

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
  initialPlanned?: PlannedPick | null;
  strategies: Strategy[];
  models: ModelInfo[];
  defaultModel: string;
  /** Credits for one picture with each model; null when it has no price and cannot be used. */
  modelCredits: Record<string, Record<string, number[]> | null>;
  savedLooks: SavedLook[];
  /** Owners and admins only. */
  canManageLooks: boolean;
  onLooksChanged: () => void;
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
  savedLooks,
  canManageLooks,
  onLooksChanged,
  onBriefStarted,
}: StudioSetupFormProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const startSignal = initialSignalId ? signals.find((s) => s.id === initialSignalId) : undefined;
  const plannedItem = initialPlanned?.post;
  const plannedPlatform = STUDIO_PLATFORMS.find((p) => p === plannedItem?.platform.toLowerCase());

  const [sourceKind, setSourceKind] = useState<SourceKind>(plannedItem ? "strategy" : startSignal ? "trend" : "topic");
  const [topic, setTopic] = useState(plannedItem?.title ?? startSignal?.topic ?? "");
  const [signalId, setSignalId] = useState(startSignal?.id ?? "");
  const [strategyId, setStrategyId] = useState(initialPlanned?.strategyId ?? "");
  const [planPostId, setPlanPostId] = useState(plannedItem?.id ?? "");
  const [platforms, setPlatforms] = useState<StudioPlatformId[]>([plannedPlatform ?? "instagram"]);
  const [postType, setPostType] = useState<"single" | "carousel">("single");
  const [variantCount, setVariantCount] = useState(2);
  const [slideCount, setSlideCount] = useState<number>(CAROUSEL_SLIDES.default);
  const [look, setLook] = useState<LookChoice>({ styleId: OWN_LOOK_ID, text: "", reference: null });
  const [model, setModel] = useState<string>(defaultModel);
  const [ratio, setRatio] = useState<StudioRatio>(shapeFor([plannedPlatform ?? "instagram"]));
  const [uploading, setUploading] = useState(false);

  const selectedModel = models.find((m) => m.id === model) ?? models[0];
  const allowedRatios = useMemo(() => STUDIO_RATIOS.filter((r) => (selectedModel?.aspectRatios ?? STUDIO_RATIOS).includes(r)), [selectedModel]);
  const maxVariants = Math.min(MAX_VARIANTS, selectedModel?.maxVariants ?? MAX_VARIANTS);
  const strategy = strategies.find((s) => s.id === strategyId) ?? null;
  const pictures = postType === "carousel" ? slideCount : variantCount;
  const total = modelCredits[model]?.[ratio]?.[pictures - 1] ?? null;
  const planned = STUDIO_PLATFORMS.find((p) => p === strategy?.content_calendar?.find((x) => x.id === planPostId)?.platform.toLowerCase()) ?? (sourceKind === "strategy" ? plannedPlatform : undefined);
  const blocked = platformsProblem(platforms, "picture", postType === "carousel" ? slideCount : 1, planned);
  const madeOfWords = getStudioStyle(look.styleId)?.rendersText ?? savedLooks.find((s) => s.key === look.styleId)?.madeOfWords ?? false;
  const cuts = platforms.slice(1).map((p) => `${PLATFORM_LIMITS[p].label} ${versionShape(p, ratio, madeOfWords)}`);

  // A shape the chosen model cannot make is swapped for one it can; a reference it cannot use is dropped.
  useEffect(() => {
    if (!allowedRatios.includes(ratio)) setRatio(allowedRatios[0] ?? "1:1");
    if (!selectedModel?.acceptsReferenceImage) setLook((l) => (l.reference ? { ...l, reference: null } : l));
    if (variantCount > maxVariants) setVariantCount(maxVariants);
  }, [allowedRatios, ratio, selectedModel, variantCount, maxVariants]);

  const prefer = (r: StudioRatio) => allowedRatios.includes(r) && setRatio(r);
  const pickPlatforms = (next: StudioPlatformId[]) => {
    setPlatforms(next);
    prefer(shapeFor(next));
  };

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
    if (p) pickPlatforms([p, ...platforms.filter((x) => x !== p && platforms.length > 1)]);
  }

  const ready = Boolean(topic.trim()) && (sourceKind !== "trend" || Boolean(signalId)) && (sourceKind !== "strategy" || Boolean(planPostId)) && total !== null && !blocked;

  function writeBrief() {
    startTransition(async () => {
      const res = await startStudioBriefAction({
        brandId: selectedBrandId,
        topic: topic.trim(),
        platform: platforms[0]!,
        also: platforms.slice(1),
        styleId: look.styleId,
        lookText: look.styleId === OWN_LOOK_ID ? look.text.trim() || undefined : undefined,
        aspectRatio: ratio,
        model,
        postType,
        variantCount: postType === "single" ? variantCount : undefined,
        slideCount: postType === "carousel" ? slideCount : undefined,
        sourceKind,
        signalId: sourceKind === "trend" ? signalId : undefined,
        planPostId: sourceKind === "strategy" ? planPostId : undefined,
        referenceMediaPath: look.styleId === OWN_LOOK_ID ? look.reference?.key : undefined,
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
                  {(strategy.content_calendar ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.scheduled_date ?? "Any day"} · {row.platform}: {row.title}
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

      <LookCard
        value={look}
        onChange={setLook}
        // with several platforms the shape follows the platforms, not the look
        onShape={(r) => platforms.length === 1 && prefer(r)}
        brandId={selectedBrandId}
        saved={savedLooks}
        canDelete={canManageLooks}
        takesPicture={Boolean(selectedModel?.acceptsReferenceImage)}
        onBusy={setUploading}
        onDeleted={onLooksChanged}
      />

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
          <Label>Platforms</Label>
          <PlatformTicks value={platforms} onChange={pickPlatforms} kind="picture" count={postType === "carousel" ? slideCount : 1} planned={planned} />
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
          {cuts.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Cut to fit the others at no extra cost: {cuts.join(", ")}.</p>}
        </div>

        <div>
          <Label>Model</Label>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
            {models.map((m) => {
              const credits = modelCredits[m.id]?.[ratio]?.[0] ?? null;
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
            {total !== null && (
              <span className="text-xs font-semibold text-primary">
                About {total} {total === 1 ? "credit" : "credits"} for {pictures} {postType === "carousel" ? (pictures === 1 ? "slide" : "slides") : pictures === 1 ? "image" : "images"}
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
