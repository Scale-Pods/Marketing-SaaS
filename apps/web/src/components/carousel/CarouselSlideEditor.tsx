"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  CAROUSEL_RATIOS,
  CAROUSEL_SLIDE_LIMITS,
  outlineProblem,
  type CarouselRatio,
  type CarouselSlide,
} from "@growth-os/shared";
import type { CarouselJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { updateCarouselOutlineAction } from "@/app/carousel-studio/actions";

interface CarouselSlideEditorProps {
  carousel: CarouselJob;
  disabled?: boolean;
  onSaved: () => void;
}

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

function makeBlankStep(index: number): CarouselSlide {
  return {
    type: "step",
    label: `Step ${index}`,
    heading: "New step",
    items: [{ heading: "Key point", body: "Explain this step in one short line." }],
  };
}

export function CarouselSlideEditor({
  carousel,
  disabled,
  onSaved,
}: CarouselSlideEditorProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [slides, setSlides] = useState<CarouselSlide[]>(
    (carousel.outline ?? []) as unknown as CarouselSlide[],
  );
  const [aspectRatio, setAspectRatio] = useState<CarouselRatio>(
    carousel.aspect_ratio,
  );
  const [body, setBody] = useState(carousel.copy?.body ?? "");
  const [hashtagsText, setHashtagsText] = useState(
    (carousel.copy?.hashtags ?? []).join(" "),
  );
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    setSlides((carousel.outline ?? []) as unknown as CarouselSlide[]);
    setAspectRatio(carousel.aspect_ratio);
    setBody(carousel.copy?.body ?? "");
    setHashtagsText((carousel.copy?.hashtags ?? []).join(" "));
    setServerError(null);
  }, [carousel]);

  const problem = useMemo(() => outlineProblem(slides), [slides]);

  function updateSlide(idx: number, next: CarouselSlide) {
    setSlides((prev) => prev.map((s, i) => (i === idx ? next : s)));
  }

  function moveSlide(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    // First stays cover (idx 0), last stays cta (idx slides.length - 1).
    if (target <= 0 || target >= slides.length - 1) return;
    setSlides((prev) => {
      const copy = [...prev];
      const item = copy[idx]!;
      copy[idx] = copy[target]!;
      copy[target] = item;
      return copy;
    });
  }

  function addStepSlide() {
    if (slides.length >= CAROUSEL_SLIDE_LIMITS.max) return;
    const insertAt = Math.max(1, slides.length - 1);
    setSlides((prev) => [
      ...prev.slice(0, insertAt),
      makeBlankStep(insertAt),
      ...prev.slice(insertAt),
    ]);
  }

  function removeSlide(idx: number) {
    if (slides.length <= CAROUSEL_SLIDE_LIMITS.min) return;
    if (idx === 0 || idx === slides.length - 1) return;
    setSlides((prev) => prev.filter((_, i) => i !== idx));
  }

  function parseHashtags(): string[] {
    return hashtagsText
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith("#") ? t : `#${t}`));
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (problem) {
      setServerError(problem);
      return;
    }

    startTransition(async () => {
      const res = await updateCarouselOutlineAction({
        carouselJobId: carousel.id,
        outline: slides,
        aspectRatio,
        copy: {
          body: body.trim(),
          hashtags: parseHashtags(),
        },
      });
      if (!res.ok) {
        setServerError(res.error.message);
        notify(res.error.message, "error");
        return;
      }
      notify("Slides saved", "success");
      onSaved();
    });
  }

  const busy = Boolean(disabled) || isPending;

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary shadow-inner">
            <Save className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              Edit the slides ({slides.length})
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
              First slide stays the cover, last slide stays the call to action.
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          disabled={busy || slides.length >= CAROUSEL_SLIDE_LIMITS.max}
          onClick={addStepSlide}
          className="min-h-[40px]"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Add step slide
        </Button>
      </div>

      {(problem || serverError) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{serverError ?? problem}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {slides.map((slide, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === slides.length - 1;
            const canMoveUp = !isFirst && !isLast && idx > 1;
            const canMoveDown = !isFirst && !isLast && idx < slides.length - 2;
            const canRemove =
              !isFirst && !isLast && slides.length > CAROUSEL_SLIDE_LIMITS.min;

            return (
              <div
                key={`${slide.type}-${idx}`}
                className="space-y-3 rounded-2xl border border-border/70 bg-background/80 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-foreground">
                      Slide {idx + 1}
                    </span>
                    <Badge tone="blue" className="uppercase">
                      {slide.type}
                    </Badge>
                  </div>

                  {!isFirst && !isLast && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy || !canMoveUp}
                        onClick={() => moveSlide(idx, -1)}
                        aria-label={`Move slide ${idx + 1} up`}
                        className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy || !canMoveDown}
                        onClick={() => moveSlide(idx, 1)}
                        aria-label={`Move slide ${idx + 1} down`}
                        className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy || !canRemove}
                        onClick={() => removeSlide(idx)}
                        aria-label={`Remove slide ${idx + 1}`}
                        className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-destructive disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {slide.type === "cover" && (
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      maxLength={40}
                      disabled={busy}
                      value={slide.eyebrow}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, eyebrow: e.target.value })
                      }
                      placeholder="Eyebrow (optional)"
                      aria-label={`Slide ${idx + 1} eyebrow`}
                      className={INPUT_CLASS}
                    />
                    <textarea
                      rows={2}
                      maxLength={90}
                      disabled={busy}
                      value={slide.headline}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, headline: e.target.value })
                      }
                      placeholder="Headline (up to 3 lines)"
                      aria-label={`Slide ${idx + 1} headline`}
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    />
                    <input
                      type="text"
                      maxLength={160}
                      disabled={busy}
                      value={slide.subhead}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, subhead: e.target.value })
                      }
                      placeholder="Subhead (optional)"
                      aria-label={`Slide ${idx + 1} subhead`}
                      className={INPUT_CLASS}
                    />
                  </div>
                )}

                {slide.type === "step" && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        maxLength={24}
                        disabled={busy}
                        value={slide.label}
                        onChange={(e) =>
                          updateSlide(idx, { ...slide, label: e.target.value })
                        }
                        placeholder="Label (e.g. Step 1)"
                        aria-label={`Slide ${idx + 1} label`}
                        className={INPUT_CLASS}
                      />
                      <input
                        type="text"
                        maxLength={80}
                        disabled={busy}
                        value={slide.heading}
                        onChange={(e) =>
                          updateSlide(idx, { ...slide, heading: e.target.value })
                        }
                        placeholder="Heading"
                        aria-label={`Slide ${idx + 1} heading`}
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          Items (1–3)
                        </span>
                        {slide.items.length < 3 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              updateSlide(idx, {
                                ...slide,
                                items: [
                                  ...slide.items,
                                  { heading: "New point", body: "" },
                                ],
                              })
                            }
                            className="text-[11px] font-semibold text-primary hover:underline"
                          >
                            + Add item
                          </button>
                        )}
                      </div>

                      {slide.items.map((item, itemIdx) => (
                        <div
                          key={itemIdx}
                          className="space-y-1.5 rounded-xl border border-border/50 bg-fill-tertiary/30 p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              maxLength={60}
                              disabled={busy}
                              value={item.heading}
                              onChange={(e) => {
                                const items = slide.items.map((x, j) =>
                                  j === itemIdx
                                    ? { ...x, heading: e.target.value }
                                    : x,
                                );
                                updateSlide(idx, { ...slide, items });
                              }}
                              placeholder="Item heading"
                              className={INPUT_CLASS}
                            />
                            {slide.items.length > 1 && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  updateSlide(idx, {
                                    ...slide,
                                    items: slide.items.filter(
                                      (_, j) => j !== itemIdx,
                                    ),
                                  })
                                }
                                aria-label="Remove item"
                                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-muted-foreground hover:text-destructive"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            maxLength={140}
                            disabled={busy}
                            value={item.body}
                            onChange={(e) => {
                              const items = slide.items.map((x, j) =>
                                j === itemIdx ? { ...x, body: e.target.value } : x,
                              );
                              updateSlide(idx, { ...slide, items });
                            }}
                            placeholder="One short line"
                            className={INPUT_CLASS}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {slide.type === "stat" && (
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      maxLength={40}
                      disabled={busy}
                      value={slide.eyebrow}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, eyebrow: e.target.value })
                      }
                      placeholder="Eyebrow (optional)"
                      className={INPUT_CLASS}
                    />
                    <input
                      type="text"
                      maxLength={16}
                      disabled={busy}
                      value={slide.value}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, value: e.target.value })
                      }
                      placeholder="Big value (e.g. 3.4x)"
                      className={INPUT_CLASS}
                    />
                    <input
                      type="text"
                      maxLength={120}
                      disabled={busy}
                      value={slide.label}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, label: e.target.value })
                      }
                      placeholder="Stat label"
                      className={INPUT_CLASS}
                    />
                  </div>
                )}

                {slide.type === "cta" && (
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      maxLength={40}
                      disabled={busy}
                      value={slide.eyebrow}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, eyebrow: e.target.value })
                      }
                      placeholder="Eyebrow (optional)"
                      className={INPUT_CLASS}
                    />
                    <textarea
                      rows={2}
                      maxLength={90}
                      disabled={busy}
                      value={slide.headline}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, headline: e.target.value })
                      }
                      placeholder="CTA headline"
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    />
                    <input
                      type="text"
                      maxLength={80}
                      disabled={busy}
                      value={slide.action}
                      onChange={(e) =>
                        updateSlide(idx, { ...slide, action: e.target.value })
                      }
                      placeholder="Button text (e.g. Save this checklist)"
                      className={INPUT_CLASS}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-border/50 pt-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label htmlFor="edit-carousel-ratio" className="text-xs font-semibold text-foreground">
              Shape
            </label>
            <select
              id="edit-carousel-ratio"
              value={aspectRatio}
              disabled={busy}
              onChange={(e) => setAspectRatio(e.target.value as CarouselRatio)}
              className={INPUT_CLASS}
            >
              {CAROUSEL_RATIOS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="edit-carousel-hashtags" className="text-xs font-semibold text-foreground">
              Hashtags
            </label>
            <input
              id="edit-carousel-hashtags"
              type="text"
              disabled={busy}
              value={hashtagsText}
              onChange={(e) => setHashtagsText(e.target.value)}
              placeholder="#carousel #growth"
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5 sm:col-span-3">
            <label htmlFor="edit-carousel-body" className="text-xs font-semibold text-foreground">
              Post caption
            </label>
            <textarea
              id="edit-carousel-body"
              rows={3}
              maxLength={2200}
              disabled={busy}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="submit" loading={isPending} disabled={busy || Boolean(problem)} className="min-h-[40px]">
            <Save className="mr-1.5 h-4 w-4" />
            Save slides &amp; caption
          </Button>
        </div>
      </form>
    </Card>
  );
}
