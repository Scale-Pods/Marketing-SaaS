"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import type { PostFile } from "./types";

const overlayButton = "absolute flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white disabled:opacity-30";

/** The picture side of a post window: one file at a time, with arrows when there are several. */
export function MediaStage({ files, caption }: { files: PostFile[]; caption: string }) {
  const [slide, setSlide] = useState(0);
  const index = Math.min(slide, Math.max(0, files.length - 1));
  const current = files[index] ?? null;

  return (
    <div className="relative flex min-h-[200px] min-w-0 shrink-0 items-center justify-center overflow-hidden bg-black md:min-h-[520px] md:flex-1 md:shrink">
      {current?.kind === "video" && current.url ? (
        <video key={current.url} src={current.url} controls preload="metadata" className="max-h-[40vh] w-full object-contain md:max-h-[90vh]" />
      ) : current?.kind === "pdf" && current.url ? (
        <a href={current.url} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-2 p-10 text-sm font-semibold text-white">
          <ExternalLink className="h-6 w-6" /> Open the PDF
        </a>
      ) : current?.url ? (
        <img src={current.url} alt={`Attachment ${index + 1}`} className="max-h-[40vh] w-full object-contain md:max-h-[90vh]" />
      ) : current ? (
        <p className="p-10 text-center text-sm text-white/70">The preview of this file is not available.</p>
      ) : (
        <p className="max-h-[90vh] overflow-y-auto whitespace-pre-line p-8 text-center text-sm leading-relaxed text-white/90">{caption || "No caption text."}</p>
      )}
      {files.length > 1 && (
        <>
          <button type="button" onClick={() => setSlide(index - 1)} disabled={index === 0} aria-label="Previous slide" className={`${overlayButton} left-3 top-1/2 -translate-y-1/2`}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setSlide(index + 1)} disabled={index === files.length - 1} aria-label="Next slide" className={`${overlayButton} right-3 top-1/2 -translate-y-1/2`}>
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
            {index + 1} / {files.length}
          </span>
        </>
      )}
    </div>
  );
}
