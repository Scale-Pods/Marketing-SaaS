"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

interface PanelNavProps {
  onPrev?: () => void;
  onNext?: () => void;
  onClose: () => void;
  /** Off while the person is editing, so arrow keys stay with the text. */
  arrows?: boolean;
}

/** Previous, next and close at the top of a post window. Left and right arrow keys do the same. */
export function PanelNav({ onPrev, onNext, onClose, arrows = true }: PanelNavProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (!arrows || el.closest("input, textarea, select, video")) return;
      if (e.key === "ArrowLeft") onPrev?.();
      else if (e.key === "ArrowRight") onNext?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [arrows, onPrev, onNext]);

  const button = "rounded-lg p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30";
  return (
    <span className="ml-auto flex shrink-0 items-center">
      <button type="button" onClick={onPrev} disabled={!onPrev} aria-label="Previous post" className={button}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <button type="button" onClick={onNext} disabled={!onNext} aria-label="Next post" className={button}>
        <ChevronRight className="h-4 w-4" />
      </button>
      <button type="button" onClick={onClose} aria-label="Close" className={button}>
        <X className="h-4 w-4" />
      </button>
    </span>
  );
}
