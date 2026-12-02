"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  Coins,
  Info,
  RefreshCw,
} from "lucide-react";
import type { StudioJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  estimateStudioAction,
  generateStudioAction,
  saveStudioToContentAction,
} from "@/app/studio/actions";

interface StudioResultsProps {
  studioJob: StudioJob;
  signedUrls: Record<string, string>;
  disabled?: boolean;
  onRedoStarted: (jobId: string) => void;
  onSavedToContent: () => void;
}

export function StudioResults({
  studioJob,
  signedUrls,
  disabled,
  onRedoStarted,
  onSavedToContent,
}: StudioResultsProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [selectedVariant, setSelectedVariant] = useState(0);
  const [singleSlideCredits, setSingleSlideCredits] = useState<number | null>(null);
  const [savedContentId, setSavedContentId] = useState<string | null>(
    studioJob.content_item_id,
  );

  useEffect(() => {
    setSavedContentId(studioJob.content_item_id);
  }, [studioJob.id, studioJob.content_item_id]);

  useEffect(() => {
    if (studioJob.post_type !== "carousel") return;
    let cancelled = false;
    void estimateStudioAction({
      model: studioJob.model,
      aspectRatio: studioJob.aspect_ratio,
      count: 1,
    }).then((res) => {
      if (!cancelled && res.ok) {
        setSingleSlideCredits(res.data.credits);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studioJob.post_type, studioJob.model, studioJob.aspect_ratio]);

  const hasUnstamped =
    studioJob.outputs?.some((o) => o.stamped === false) ||
    studioJob.slides?.some((s) => s.output && s.output.stamped === false);

  function handleRedoSlide(slideIdx: number) {
    startTransition(async () => {
      const res = await generateStudioAction({
        studioJobId: studioJob.id,
        slide: slideIdx,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(`Redoing slide ${slideIdx + 1}…`, "success");
      onRedoStarted(res.data.jobId);
    });
  }

  function handleSaveToContent() {
    startTransition(async () => {
      const res = await saveStudioToContentAction({
        studioJobId: studioJob.id,
        variant: studioJob.post_type === "single" ? selectedVariant : 0,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setSavedContentId(res.data.contentItemId);
      notify("Saved to content library (/content)", "success");
      onSavedToContent();
    });
  }

  const busy = Boolean(disabled) || isPending;

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-glass-border pb-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary shadow-inner">
            <BookmarkCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              Results
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
              {studioJob.post_type === "single"
                ? "Pick your favourite version, then save it to your Content library."
                : "Review each slide in order, redo any slide if needed, and save to Content."}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1.5 text-xs font-semibold text-primary">
          <Coins className="h-3.5 w-3.5" />
          This post cost {studioJob.cost_credits} credits
        </span>
      </div>

      {studioJob.error_message && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-glass-border bg-fill-tertiary p-3 text-xs text-foreground"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <span>{studioJob.error_message}</span>
        </div>
      )}

      {hasUnstamped && (
        <div className="flex items-start gap-2 rounded-xl border border-glass-border bg-fill-tertiary p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <span>Upload a logo in the brand kit to brand your images.</span>
        </div>
      )}

      {studioJob.post_type === "single" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {(studioJob.outputs ?? []).map((out, idx) => {
            const url = signedUrls[out.path] ?? signedUrls[out.thumb_path];
            const picked = selectedVariant === idx;
            return (
              <button
                key={out.path}
                type="button"
                onClick={() => setSelectedVariant(idx)}
                aria-pressed={picked}
                className={`group relative overflow-hidden rounded-2xl border text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  picked
                    ? "border-primary ring-2 ring-primary/40"
                    : "border-glass-border hover:border-primary/50"
                }`}
              >
                {url ? (
                  <img
                    src={url}
                    alt={`${studioJob.topic} — version ${idx + 1}`}
                    className="w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-square items-center justify-center bg-fill-tertiary text-xs text-muted-foreground">
                    Image preview unavailable
                  </div>
                )}
                <div className="flex items-center justify-between bg-card px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-foreground">
                    Version {idx + 1}
                  </span>
                  {picked && (
                    <Badge tone="green">
                      <Check className="mr-1 inline h-3 w-3" />
                      Selected
                    </Badge>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {(studioJob.slides ?? []).map((slide, idx) => {
            const url = slide.output
              ? signedUrls[slide.output.path] ??
                signedUrls[slide.output.thumb_path]
              : undefined;
            return (
              <div
                key={slide.idx}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-glass-border bg-background"
              >
                {url ? (
                  <img
                    src={url}
                    alt={`Slide ${idx + 1}: ${slide.title}`}
                    className="w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-square items-center justify-center bg-fill-tertiary p-4 text-center text-xs text-muted-foreground">
                    {slide.status === "failed"
                      ? slide.error ?? "Slide failed"
                      : "No image yet"}
                  </div>
                )}

                <div className="space-y-2.5 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Slide {idx + 1}: {slide.title}
                    </span>
                    <Badge
                      tone={
                        slide.status === "done"
                          ? "green"
                          : slide.status === "failed"
                            ? "orange"
                            : "grey"
                      }
                      className="capitalize"
                    >
                      {slide.status}
                    </Badge>
                  </div>

                  {slide.status === "failed" && slide.error && (
                    <p className="text-xs text-destructive">{slide.error}</p>
                  )}

                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => handleRedoSlide(slide.idx)}
                    className="min-h-[40px] w-full"
                  >
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    Redo this slide
                    {singleSlideCredits !== null
                      ? ` (${singleSlideCredits} cr)`
                      : ""}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-glass-border pt-4">
        {savedContentId ? (
          <Link
            href="/content"
            className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
          >
            <BookmarkCheck className="h-4 w-4" />
            Saved! Open Content library &rarr;
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">
            Save this post to publish or review it later.
          </span>
        )}

        <Button
          type="button"
          onClick={handleSaveToContent}
          loading={isPending}
          disabled={busy}
          className="min-h-[40px]"
        >
          <BookmarkCheck className="mr-1.5 h-4 w-4" />
          {savedContentId ? "Save again to content" : "Save to content"}
        </Button>
      </div>
    </Card>
  );
}
