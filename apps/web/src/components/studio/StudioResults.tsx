"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, BookmarkCheck, Check, Info, RefreshCw } from "lucide-react";
import { clsx } from "clsx";
import type { StudioJob } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { submitForReviewAction } from "@/app/review/actions";
import { estimateStudioAction, generateStudioAction, saveStudioToContentAction } from "@/app/studio/actions";
import { Lightbox } from "./Lightbox";

interface StudioResultsProps {
  studioJob: StudioJob;
  signedUrls: Record<string, string>;
  onRedoStarted: (jobId: string) => void;
  onSaved: () => void;
}

export function StudioResults({ studioJob, signedUrls, onRedoStarted, onSaved }: StudioResultsProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [picked, setPicked] = useState(0);
  const [zoom, setZoom] = useState<{ url: string; index: number } | null>(null);
  const [redoCredits, setRedoCredits] = useState<number | null>(null);
  const [contentId, setContentId] = useState<string | null>(studioJob.content_item_id);
  const [sent, setSent] = useState(false);

  const carousel = studioJob.post_type === "carousel";
  const outputs = studioJob.outputs ?? [];
  const slides = studioJob.slides ?? [];
  const urlOf = (o: { path: string; thumb_path: string } | null | undefined) => (o ? (signedUrls[o.path] ?? signedUrls[o.thumb_path]) : undefined);

  useEffect(() => setContentId(studioJob.content_item_id), [studioJob.id, studioJob.content_item_id]);

  useEffect(() => {
    let cancelled = false;
    void estimateStudioAction({ model: studioJob.model, aspectRatio: studioJob.aspect_ratio, count: carousel ? 1 : Math.max(1, studioJob.variant_count) }).then((res) => {
      if (!cancelled && res.ok) setRedoCredits(res.data.credits);
    });
    return () => {
      cancelled = true;
    };
  }, [carousel, studioJob.model, studioJob.aspect_ratio, studioJob.variant_count]);

  function redo(slide?: number) {
    startTransition(async () => {
      const res = await generateStudioAction({ studioJobId: studioJob.id, ...(slide !== undefined && { slide }) });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(slide === undefined ? "Making new options…" : `Redoing slide ${slide + 1}…`, "success");
      onRedoStarted(res.data.jobId);
    });
  }

  /** Saves the chosen result to the content library, and (optionally) sends that item to Creative Review. */
  function keep(review: boolean) {
    startTransition(async () => {
      const saved = await saveStudioToContentAction({ studioJobId: studioJob.id, variant: carousel ? 0 : picked });
      if (!saved.ok) {
        notify(saved.error.message, "error");
        return;
      }
      const itemId = saved.data.contentItemId as string;
      setContentId(itemId);
      if (review) {
        const res = await submitForReviewAction({ itemId });
        if (!res.ok) {
          notify(`Saved to your content library, but it was not sent for review: ${res.error.message}`, "error");
          onSaved();
          return;
        }
        setSent(true);
        notify("Sent to Creative Review", "success");
      } else {
        notify("Saved to your content library", "success");
      }
      onSaved();
    });
  }

  const unstamped = outputs.some((o) => o.stamped === false) || slides.some((s) => s.output && s.output.stamped === false);
  const complete = carousel ? slides.length > 0 && slides.every((s) => s.output) : outputs.length > 0;
  const caption = [studioJob.copy?.hook, studioJob.copy?.body, studioJob.copy?.cta].filter(Boolean).join("\n\n");

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">{carousel ? "Slides" : "Pick one"}</h3>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">This post cost {studioJob.cost_credits} credits</span>
          {!carousel && (
            <Button variant="ghost" onClick={() => redo()} disabled={isPending} className="min-h-[36px]">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Re-roll{redoCredits !== null ? ` (${redoCredits} credits)` : ""}
            </Button>
          )}
        </div>
      </div>

      {studioJob.error_message && (
        <p role="status" className="panel flex items-start gap-2 !p-3 text-xs text-foreground">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {studioJob.error_message}
        </p>
      )}
      {unstamped && (
        <p className="panel flex items-start gap-2 !p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> Add a logo on the Business page to have it stamped on your pictures.
        </p>
      )}

      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {carousel
          ? slides.map((s, i) => {
              const url = urlOf(s.output);
              return (
                <div key={s.idx} className="panel flex flex-col overflow-hidden !p-0">
                  {url ? (
                    <button type="button" onClick={() => setZoom({ url, index: i })} aria-label={`View slide ${i + 1}`}>
                      <img src={url} alt={s.title} className="w-full object-cover" />
                    </button>
                  ) : (
                    <div className="flex aspect-square items-center justify-center p-4 text-center text-xs text-muted-foreground">{s.status === "failed" ? (s.error ?? "This slide failed.") : "No image yet"}</div>
                  )}
                  <div className="space-y-1 p-3">
                    <p className="truncate text-xs font-semibold text-foreground">
                      Slide {i + 1}: {s.title}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">{s.caption}</p>
                    <Button variant="ghost" onClick={() => redo(s.idx)} disabled={isPending} className="min-h-[36px] w-full">
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Redo this slide{redoCredits !== null ? ` (${redoCredits})` : ""}
                    </Button>
                  </div>
                </div>
              );
            })
          : outputs.map((o, i) => {
              const url = urlOf(o);
              const chosen = picked === i;
              return (
                <div key={o.path} className={clsx("relative overflow-hidden rounded-xl border-2", chosen ? "border-primary" : "border-border")}>
                  {url ? (
                    <button type="button" onClick={() => setZoom({ url, index: i })} className="block w-full" aria-label={`View option ${i + 1}`}>
                      <img src={url} alt={`Option ${i + 1}`} className="w-full" />
                    </button>
                  ) : (
                    <div className="flex aspect-square items-center justify-center text-xs text-muted-foreground">Preview unavailable</div>
                  )}
                  <button
                    type="button"
                    onClick={() => setPicked(i)}
                    aria-pressed={chosen}
                    aria-label={chosen ? `Option ${i + 1} is selected` : `Use option ${i + 1}`}
                    className={clsx("absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full", chosen ? "bg-primary text-ctaText" : "bg-black/55 text-white")}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {contentId ? (
          <Link href={sent ? "/review" : "/content"} className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
            <BookmarkCheck className="h-4 w-4" /> {sent ? "Open Creative Review" : "Saved. Open the content library"} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">{complete ? "Send it for review, or just keep it in your content library." : "Every slide needs a picture before this can be kept."}</span>
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => keep(false)} disabled={isPending || !complete} className="min-h-[40px]">
            Save to content
          </Button>
          <Button onClick={() => keep(true)} loading={isPending} disabled={!complete || sent} className="min-h-[40px]">
            {sent ? "Sent" : "Send to Review"} <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>

      {zoom && (
        <Lightbox
          url={zoom.url}
          platform={studioJob.platform}
          caption={caption}
          hashtags={studioJob.copy?.hashtags ?? []}
          onClose={() => setZoom(null)}
          footer={
            !carousel ? (
              <Button
                onClick={() => {
                  setPicked(zoom.index);
                  setZoom(null);
                }}
                className="mt-auto min-h-[40px]"
              >
                <Check className="mr-1.5 h-4 w-4" /> Use this image
              </Button>
            ) : undefined
          }
        />
      )}
    </Card>
  );
}
