"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { PlatformBadge } from "@/components/ui/PlatformBadge";

/** A generated picture at full size beside the words it would be posted with. Sits above any open window. */
export function Lightbox({ url, platform, caption, hashtags, onClose, footer }: { url: string; platform: string; caption: string; hashtags: string[]; onClose: () => void; footer?: React.ReactNode }) {
  useEffect(() => {
    // Captured first, so Escape closes this and not the window underneath it too.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Post preview">
      <div className="modal-overlay absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="modal-panel relative grid max-h-[92vh] w-full max-w-4xl gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_300px]">
        <img src={url} alt="Generated picture" className="max-h-[84vh] w-full rounded-lg object-contain" />
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <PlatformBadge platform={platform} />
            <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">{caption}</p>
          {hashtags.length > 0 && <p className="text-xs text-primary">{hashtags.join(" ")}</p>}
          {footer}
        </div>
      </div>
    </div>,
    document.body,
  );
}
