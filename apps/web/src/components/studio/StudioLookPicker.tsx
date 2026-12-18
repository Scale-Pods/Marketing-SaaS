"use client";

import { Image as ImageIcon } from "lucide-react";
import { clsx } from "clsx";
import { STUDIO_STYLES, type StudioStyle } from "@growth-os/shared";

/**
 * Preview pictures for the look gallery: free stock images, listed with their sources in docs/studio-look-credits.md.
 * A look without one shows an icon. They show the treatment, not what the model will draw.
 */
const WITH_PICTURE = new Set([
  "editorial-photo",
  "cinematic-portrait",
  "typographic-poster",
  "data-card",
  "isometric-3d",
  "neon-tech",
  "paper-collage",
  "whiteboard-diagram",
  "split-before-after",
  "macro-texture",
]);

export function StudioLookPicker({ value, onChange, disabled }: { value: string; onChange: (style: StudioStyle) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
      {STUDIO_STYLES.map((style) => {
        const active = style.id === value;
        return (
          <button
            key={style.id}
            type="button"
            disabled={disabled}
            onClick={() => onChange(style)}
            aria-pressed={active}
            className={clsx(
              "overflow-hidden rounded-xl border-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50",
              active ? "border-primary bg-fill-secondary" : "border-border bg-fill-tertiary hover:border-primary/40",
            )}
          >
            <div className="flex aspect-[4/3] w-full items-center justify-center bg-fill-tertiary">
              {WITH_PICTURE.has(style.id) ? (
                <img src={`/studio-looks/${style.id}.jpg`} alt="" loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="h-5 w-5 text-muted-foreground" />
              )}
            </div>
            <div className="px-2.5 py-2">
              <div className="text-xs font-semibold text-foreground">{style.label}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{style.bestFor}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
