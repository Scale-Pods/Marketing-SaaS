"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight, BookmarkCheck, Download, Film, Maximize2, RefreshCw } from "lucide-react";
import { ESTIMATED_CREDITS, SLIDE_TAPS, type CarouselExport, type StudioPlatformId } from "@growth-os/shared";
import type { CarouselJob } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { ChangeBox, EarlierWords } from "@/components/posts/ChangeBox";
import { PlatformTabs, PostText } from "@/components/posts/PlatformWords";
import { sendToReview } from "@/lib/client/send-to-review";
import { changeCarouselAction, renderCarouselAction, restoreCarouselAction, saveCarouselToContentAction } from "@/app/(app)/carousel-studio/actions";
import { ExportChoice } from "./ExportChoice";

interface CarouselRenderPanelProps {
  carousel: CarouselJob;
  signedUrls: Record<string, string>;
  onRenderStarted: (jobId: string) => void;
  onSaved: () => void;
  /** A change is being made: the slides stay on the screen, and nothing else can be started. */
  changing?: boolean;
}

/** The finished slides: view and download them, keep them, or send them for review. */
export function CarouselRenderPanel({ carousel, signedUrls, onRenderStarted, onSaved, changing }: CarouselRenderPanelProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [exports, setExports] = useState<CarouselExport[]>(carousel.exports?.length ? carousel.exports : ["png", "pdf"]);
  const [zoom, setZoom] = useState<{ url: string; title: string } | null>(null);
  const [contentId, setContentId] = useState<string | null>(carousel.content_item_id);
  const [sent, setSent] = useState(false);
  const [shown, setShown] = useState<StudioPlatformId>(carousel.platform);

  const disabled = isPending || Boolean(changing);
  const history = carousel.history ?? [];
  const slides = carousel.outputs?.slides ?? [];
  const pdfUrl = carousel.outputs?.pdf_path ? signedUrls[carousel.outputs.pdf_path] : undefined;

  function render() {
    startTransition(async () => {
      const res = await renderCarouselAction({ carouselJobId: carousel.id, exports });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Rendering your slides…", "success");
      onRenderStarted(res.data.jobId);
    });
  }

  function change(note: string, done: () => void) {
    startTransition(async () => {
      const res = await changeCarouselAction({ carouselJobId: carousel.id, note });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      done();
      onRenderStarted(res.data.jobId);
    });
  }

  function bringBack(index: number) {
    startTransition(async () => {
      const res = await restoreCarouselAction({ carouselJobId: carousel.id, index });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Brought back. Drawing the slides again…", "success");
        onRenderStarted(res.data.jobId);
      }
    });
  }

  /** Saves the carousel to Creative Review, and (optionally) asks someone to review it. */
  function keep(review: boolean) {
    startTransition(async () => {
      const saved = await saveCarouselToContentAction({ carouselJobId: carousel.id });
      if (!saved.ok) {
        notify(saved.error.message, "error");
        return;
      }
      setContentId(saved.data.contentItemId);
      const posts = saved.data.contentItemIds.length;
      if (!review) notify(posts > 1 ? `${posts} posts saved to Creative Review` : "Saved to Creative Review", "success");
      else {
        const problem = await sendToReview(saved.data.toReview);
        if (problem) notify(`Saved to Creative Review, but not everything was sent for review: ${problem}`, "error");
        else {
          setSent(true);
          notify(posts > 1 ? `${posts} posts sent to Creative Review` : "Sent to Creative Review", "success");
        }
      }
      onSaved();
    });
  }

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">Rendered slides ({slides.length})</h3>
        {pdfUrl && (
          <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost !px-3 !py-2 text-xs">
            <Download className="h-4 w-4 text-primary" /> Download PDF
          </a>
        )}
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))" }}>
        {slides.map((sl) => {
          const thumb = signedUrls[sl.thumb_path] ?? signedUrls[sl.png_path];
          const full = signedUrls[sl.png_path] ?? thumb;
          const video = sl.mp4_path ? signedUrls[sl.mp4_path] : undefined;
          const title = `Slide ${sl.idx + 1}`;
          return (
            <div key={sl.idx} className="panel overflow-hidden !p-0">
              {video ? (
                <video src={video} poster={thumb} controls preload="metadata" className="w-full" />
              ) : thumb ? (
                <button type="button" onClick={() => full && setZoom({ url: full, title })} aria-label={`View ${title} at full size`} className="block w-full">
                  <img src={thumb} alt={title} className="w-full object-cover" />
                </button>
              ) : (
                <div className="flex aspect-[4/5] items-center justify-center text-xs text-muted-foreground">Preview unavailable</div>
              )}
              <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="font-semibold text-foreground">{title}</span>
                <span className="flex gap-3">
                  {video && (
                    <a href={video} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Film className="h-3.5 w-3.5" /> MP4
                    </a>
                  )}
                  {full && (
                    <button type="button" onClick={() => setZoom({ url: full, title })} className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Maximize2 className="h-3.5 w-3.5" /> Image
                    </button>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {carousel.error_message && (
        <p role="status" className="panel !p-3 text-xs text-foreground">
          {carousel.error_message}
        </p>
      )}

      <PlatformTabs platforms={[carousel.platform, ...carousel.versions.map((v) => v.platform)]} value={shown} onChange={setShown} />
      <PostText words={carousel.versions.find((v) => v.platform === shown) ?? carousel.copy ?? {}} />

      <EarlierWords history={history} onBringBack={bringBack} disabled={disabled} />
      <ChangeBox disabled={disabled} wordTaps={SLIDE_TAPS} wordCredits={ESTIMATED_CREDITS["carousel.revise"] ?? 1} onWords={change} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-4">
        {contentId ? (
          <Link href="/review" className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
            <BookmarkCheck className="h-4 w-4" /> {sent ? "Open Creative Review" : "Saved. Open Creative Review"} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">Send it for review, or just save it in Creative Review.</span>
        )}
        {contentId && carousel.unsaved && !sent && <span className="text-xs text-muted-foreground">Changed since you saved. Press Save to update it in Creative Review.</span>}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => keep(false)} disabled={disabled || slides.length === 0} className="min-h-[40px]">
            Save
          </Button>
          <Button onClick={() => keep(true)} loading={isPending} disabled={slides.length === 0 || sent || changing} className="min-h-[40px]">
            {sent ? "Sent" : "Send to Review"} <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-4">
        <ExportChoice value={exports} onChange={setExports} disabled={disabled} />
        <Button variant="ghost" onClick={render} disabled={disabled} className="min-h-[40px]">
          <RefreshCw className="mr-1.5 h-4 w-4" /> Render again
        </Button>
      </div>

      <Modal open={Boolean(zoom)} onClose={() => setZoom(null)} title={zoom?.title ?? ""} size="lg">
        {zoom && <img src={zoom.url} alt={zoom.title} className="mx-auto max-h-[75vh] w-auto rounded-xl object-contain" />}
      </Modal>
    </Card>
  );
}
