"use client";

import { useEffect, useState, useTransition } from "react";
import { Coins, Image as ImageIcon, Save } from "lucide-react";
import type { StudioJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  estimateStudioAction,
  generateStudioAction,
  updateStudioDraftAction,
} from "@/app/studio/actions";

interface StudioBriefEditorProps {
  studioJob: StudioJob;
  disabled?: boolean;
  onSaved: () => void;
  onPicturesStarted: (jobId: string) => void;
}

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function StudioBriefEditor({
  studioJob,
  disabled,
  onSaved,
  onPicturesStarted,
}: StudioBriefEditorProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [hook, setHook] = useState(studioJob.copy?.hook ?? "");
  const [body, setBody] = useState(studioJob.copy?.body ?? "");
  const [hashtagsText, setHashtagsText] = useState(
    (studioJob.copy?.hashtags ?? []).join(" "),
  );
  const [cta, setCta] = useState(studioJob.copy?.cta ?? "");
  const [imagePrompt, setImagePrompt] = useState(studioJob.image_prompt ?? "");
  const [slides, setSlides] = useState(studioJob.slides ?? []);
  const [imageCredits, setImageCredits] = useState<number | null>(null);

  useEffect(() => {
    setHook(studioJob.copy?.hook ?? "");
    setBody(studioJob.copy?.body ?? "");
    setHashtagsText((studioJob.copy?.hashtags ?? []).join(" "));
    setCta(studioJob.copy?.cta ?? "");
    setImagePrompt(studioJob.image_prompt ?? "");
    setSlides(studioJob.slides ?? []);
  }, [studioJob]);

  useEffect(() => {
    const count =
      studioJob.post_type === "single"
        ? Math.max(1, studioJob.variant_count || 1)
        : Math.max(1, studioJob.slides?.length || studioJob.slide_count || 1);
    let cancelled = false;
    void estimateStudioAction({
      model: studioJob.model,
      aspectRatio: studioJob.aspect_ratio,
      count,
    }).then((res) => {
      if (!cancelled && res.ok) {
        setImageCredits(res.data.credits);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studioJob]);

  function parseHashtags(): string[] {
    return hashtagsText
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith("#") ? t : `#${t}`));
  }

  function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await updateStudioDraftAction({
        studioJobId: studioJob.id,
        copy: {
          hook: hook.trim(),
          body: body.trim(),
          hashtags: parseHashtags(),
          cta: cta.trim(),
        },
        ...(studioJob.post_type === "single"
          ? { imagePrompt: imagePrompt.trim() }
          : {
              slides: slides.map((s) => ({
                idx: s.idx,
                title: s.title,
                caption: s.caption,
                imagePrompt: s.image_prompt,
              })),
            }),
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Draft updated", "success");
      onSaved();
    });
  }

  function handleGeneratePictures() {
    startTransition(async () => {
      const res = await generateStudioAction({ studioJobId: studioJob.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Making pictures…", "success");
      onPicturesStarted(res.data.jobId);
    });
  }

  const busy = Boolean(disabled) || isPending;

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-glass-border pb-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary shadow-inner">
            <Save className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              Review the brief
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
              Fine-tune the caption and image prompt before generating pictures.
            </p>
          </div>
        </div>
        {imageCredits !== null && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1.5 text-xs font-semibold text-primary">
            <Coins className="h-3.5 w-3.5" />
            Pictures cost {imageCredits} credits
          </span>
        )}
      </div>

      <form onSubmit={handleSaveDraft} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="brief-hook" className="text-xs font-semibold text-foreground">
              Hook
            </label>
            <input
              id="brief-hook"
              type="text"
              maxLength={300}
              disabled={busy}
              value={hook}
              onChange={(e) => setHook(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="brief-cta" className="text-xs font-semibold text-foreground">
              Call to action
            </label>
            <input
              id="brief-cta"
              type="text"
              maxLength={300}
              disabled={busy}
              value={cta}
              onChange={(e) => setCta(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="brief-body" className="text-xs font-semibold text-foreground">
            Body
          </label>
          <textarea
            id="brief-body"
            rows={4}
            maxLength={3000}
            disabled={busy}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="w-full rounded-xl border border-glass-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="brief-hashtags" className="text-xs font-semibold text-foreground">
            Hashtags (space-separated)
          </label>
          <input
            id="brief-hashtags"
            type="text"
            disabled={busy}
            value={hashtagsText}
            onChange={(e) => setHashtagsText(e.target.value)}
            placeholder="#marketing #growth"
            className={INPUT_CLASS}
          />
        </div>

        {studioJob.post_type === "single" ? (
          <div className="space-y-1.5">
            <label htmlFor="brief-prompt" className="text-xs font-semibold text-foreground">
              Image prompt
            </label>
            <textarea
              id="brief-prompt"
              rows={3}
              maxLength={4000}
              disabled={busy}
              value={imagePrompt}
              onChange={(e) => setImagePrompt(e.target.value)}
              className="w-full rounded-xl border border-glass-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
          </div>
        ) : (
          <div className="space-y-3">
            <span className="block text-xs font-semibold text-foreground">
              Carousel slides ({slides.length})
            </span>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {slides.map((slide, idx) => (
                <div
                  key={slide.idx}
                  className="space-y-2.5 rounded-xl border border-glass-border bg-background p-3.5"
                >
                  <p className="text-xs font-semibold text-primary">
                    Slide {idx + 1}
                  </p>
                  <div className="space-y-1">
                    <label
                      htmlFor={`slide-title-${slide.idx}`}
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Title
                    </label>
                    <input
                      id={`slide-title-${slide.idx}`}
                      type="text"
                      maxLength={120}
                      disabled={busy}
                      value={slide.title}
                      onChange={(e) =>
                        setSlides((prev) =>
                          prev.map((s) =>
                            s.idx === slide.idx ? { ...s, title: e.target.value } : s,
                          ),
                        )
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor={`slide-caption-${slide.idx}`}
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Caption
                    </label>
                    <textarea
                      id={`slide-caption-${slide.idx}`}
                      rows={2}
                      maxLength={600}
                      disabled={busy}
                      value={slide.caption}
                      onChange={(e) =>
                        setSlides((prev) =>
                          prev.map((s) =>
                            s.idx === slide.idx ? { ...s, caption: e.target.value } : s,
                          ),
                        )
                      }
                      className="w-full rounded-xl border border-glass-border bg-background px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor={`slide-prompt-${slide.idx}`}
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Image prompt
                    </label>
                    <textarea
                      id={`slide-prompt-${slide.idx}`}
                      rows={2}
                      maxLength={4000}
                      disabled={busy}
                      value={slide.image_prompt}
                      onChange={(e) =>
                        setSlides((prev) =>
                          prev.map((s) =>
                            s.idx === slide.idx
                              ? { ...s, image_prompt: e.target.value }
                              : s,
                          ),
                        )
                      }
                      className="w-full rounded-xl border border-glass-border bg-background px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-glass-border pt-4">
          <Button type="submit" variant="ghost" loading={isPending} disabled={busy} className="min-h-[40px]">
            <Save className="mr-1.5 h-4 w-4" />
            Save changes
          </Button>

          <Button
            type="button"
            onClick={handleGeneratePictures}
            loading={isPending}
            disabled={busy}
            className="min-h-[40px]"
          >
            <ImageIcon className="mr-1.5 h-4 w-4" />
            Make the pictures
            {imageCredits !== null ? ` (${imageCredits} credits)` : ""}
          </Button>
        </div>
      </form>
    </Card>
  );
}
