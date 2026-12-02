"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  BookmarkCheck,
  Download,
  Film,
  Maximize2,
  Play,
  Sparkles,
} from "lucide-react";
import type { CarouselExport } from "@growth-os/shared";
import type { CarouselJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import {
  renderCarouselAction,
  saveCarouselToContentAction,
} from "@/app/carousel-studio/actions";

interface CarouselRenderPanelProps {
  carousel: CarouselJob;
  signedUrls: Record<string, string>;
  disabled?: boolean;
  onRenderStarted: (jobId: string) => void;
  onSavedToContent: () => void;
}

export function CarouselRenderPanel({
  carousel,
  signedUrls,
  disabled,
  onRenderStarted,
  onSavedToContent,
}: CarouselRenderPanelProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [exportPdf, setExportPdf] = useState(
    carousel.exports?.includes("pdf") ?? true,
  );
  const [exportMp4, setExportMp4] = useState(
    carousel.exports?.includes("mp4") ?? false,
  );
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [zoomTitle, setZoomTitle] = useState<string>("");
  const [savedContentId, setSavedContentId] = useState<string | null>(
    carousel.content_item_id,
  );

  function handleRender() {
    const exports: CarouselExport[] = ["png"];
    if (exportPdf) exports.push("pdf");
    if (exportMp4) exports.push("mp4");

    startTransition(async () => {
      const res = await renderCarouselAction({
        carouselJobId: carousel.id,
        exports,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Rendering carousel slides…", "success");
      onRenderStarted(res.data.jobId);
    });
  }

  function handleSaveToContent() {
    startTransition(async () => {
      const res = await saveCarouselToContentAction({
        carouselJobId: carousel.id,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setSavedContentId(res.data.contentItemId);
      notify("Saved carousel to Content library", "success");
      onSavedToContent();
    });
  }

  const busy = Boolean(disabled) || isPending;
  const renderedSlides = carousel.outputs?.slides ?? [];
  const pdfUrl = carousel.outputs?.pdf_path
    ? signedUrls[carousel.outputs.pdf_path]
    : undefined;

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary shadow-inner">
            <Play className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              3. Render &amp; export
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
              Rendering is free — export branded PNG slides, a LinkedIn PDF, or per-slide MP4 videos.
            </p>
          </div>
        </div>

        <Badge tone="green">Rendering is free</Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex min-h-[52px] items-center gap-2.5 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2.5 text-xs">
          <input type="checkbox" checked disabled className="h-4 w-4 accent-primary" />
          <div>
            <p className="font-semibold text-foreground">Images (PNG)</p>
            <p className="text-[11px] text-muted-foreground">Always included</p>
          </div>
        </label>

        <label className="flex min-h-[52px] cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-background px-3.5 py-2.5 text-xs hover:bg-fill-tertiary">
          <input
            type="checkbox"
            checked={exportPdf}
            disabled={busy}
            onChange={(e) => setExportPdf(e.target.checked)}
            className="h-4 w-4 accent-primary"
          />
          <div>
            <p className="font-semibold text-foreground">PDF document</p>
            <p className="text-[11px] text-muted-foreground">For LinkedIn carousels</p>
          </div>
        </label>

        <label className="flex min-h-[52px] cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-background px-3.5 py-2.5 text-xs hover:bg-fill-tertiary">
          <input
            type="checkbox"
            checked={exportMp4}
            disabled={busy}
            onChange={(e) => setExportMp4(e.target.checked)}
            className="h-4 w-4 accent-primary"
          />
          <div>
            <p className="font-semibold text-foreground">Video (MP4 per slide)</p>
            <p className="text-[11px] text-muted-foreground">~20 seconds per slide</p>
          </div>
        </label>
      </div>

      {carousel.status === "rendering" && carousel.progress && (
        <div className="rounded-xl border border-border/60 bg-fill-tertiary p-3.5 text-xs">
          <div className="flex items-center justify-between font-semibold text-foreground">
            <span>{carousel.progress.stage ?? "Rendering slides…"}</span>
            <span>
              {carousel.progress.done ?? 0} of{" "}
              {carousel.progress.total ?? carousel.slide_count}
            </span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          onClick={handleRender}
          loading={isPending}
          disabled={busy}
          className="min-h-[40px]"
        >
          <Sparkles className="mr-1.5 h-4 w-4" />
          {carousel.status === "done" ? "Render again" : "Render carousel"}
        </Button>

        {pdfUrl && (
          <a
            href={pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-fill-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Download className="h-4 w-4 text-primary" />
            Download PDF
          </a>
        )}
      </div>

      {carousel.status === "done" && renderedSlides.length > 0 && (
        <div className="space-y-4 border-t border-border/50 pt-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {renderedSlides.map((sl) => {
              const thumbUrl = signedUrls[sl.thumb_path] ?? signedUrls[sl.png_path];
              const fullUrl = signedUrls[sl.png_path] ?? thumbUrl;
              const mp4Url = sl.mp4_path ? signedUrls[sl.mp4_path] : undefined;

              return (
                <div
                  key={sl.idx}
                  className="overflow-hidden rounded-2xl border border-border bg-background"
                >
                  {thumbUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (fullUrl) {
                          setZoomUrl(fullUrl);
                          setZoomTitle(`Slide ${sl.idx + 1}`);
                        }
                      }}
                      className="group relative block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <img
                        src={thumbUrl}
                        alt={`Carousel slide ${sl.idx + 1}`}
                        className="w-full object-cover"
                      />
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg bg-background/85 px-2 py-1 text-[11px] font-semibold text-foreground opacity-90 backdrop-blur-sm">
                        <Maximize2 className="h-3 w-3" />
                        Full size
                      </span>
                    </button>
                  ) : (
                    <div className="flex aspect-[4/5] items-center justify-center bg-fill-tertiary text-xs text-muted-foreground">
                      Preview unavailable
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                    <span className="font-semibold text-foreground">
                      Slide {sl.idx + 1}
                    </span>
                    {mp4Url && (
                      <a
                        href={mp4Url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        <Film className="h-3.5 w-3.5" />
                        MP4
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-4">
            {savedContentId ? (
              <Link
                href="/content"
                className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
              >
                <BookmarkCheck className="h-4 w-4" />
                Saved! Open Content library &rarr;
              </Link>
            ) : (
              <span className="text-xs text-muted-foreground">
                Save this rendered deck to your Content library.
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
        </div>
      )}

      <Modal
        open={Boolean(zoomUrl)}
        onClose={() => setZoomUrl(null)}
        title={zoomTitle}
        size="lg"
      >
        {zoomUrl && (
          <img
            src={zoomUrl}
            alt={zoomTitle}
            className="mx-auto max-h-[75vh] w-auto rounded-xl object-contain"
          />
        )}
      </Modal>
    </Card>
  );
}
