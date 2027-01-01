"use client";

import { Check } from "lucide-react";
import { clsx } from "clsx";
import { PLATFORM_LIMITS, STUDIO_PLATFORMS, platformBlock, type PostKind, type StudioPlatformId } from "@growth-os/shared";
import { PlatformBadge } from "@/components/ui/PlatformBadge";

/** Why the picked platforms cannot take this post, or null when they all can. The planned post's own platform is left alone. */
export function platformsProblem(picked: readonly StudioPlatformId[], kind: PostKind, count: number, planned?: StudioPlatformId): string | null {
  for (const p of picked) {
    const why = p === planned ? null : platformBlock(p, kind, count);
    if (why) return why;
  }
  return null;
}

interface PlatformTicksProps {
  /** The picked platforms, the main one first. Never empty. */
  value: StudioPlatformId[];
  onChange: (next: StudioPlatformId[]) => void;
  kind: PostKind;
  /** Pictures in the post. */
  count?: number;
  /** The platform of the planned post being made: always allowed. */
  planned?: StudioPlatformId;
  disabled?: boolean;
  /** Offer only these. */
  only?: readonly StudioPlatformId[];
}

/** One idea, several platforms: tick each one the post is for. One that cannot take this kind of post says why. */
export function PlatformTicks({ value, onChange, kind, count = 1, planned, disabled, only = STUDIO_PLATFORMS }: PlatformTicksProps) {
  const why = (p: StudioPlatformId) => (p === planned ? null : platformBlock(p, kind, count));
  const notes = only.map(why).filter((x): x is string => Boolean(x));
  const wrong = value.some(why);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Platforms">
        {only.map((p) => {
          const on = value.includes(p);
          return (
            <button
              key={p}
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={PLATFORM_LIMITS[p].label}
              disabled={disabled || (!on && Boolean(why(p))) || (on && value.length === 1)}
              onClick={() => onChange(on ? value.filter((x) => x !== p) : [...value, p])}
              className={clsx(
                "flex items-center gap-1 rounded-full border-2 p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                on ? "border-primary" : "border-border",
                !on && why(p) && "cursor-not-allowed opacity-40",
              )}
            >
              <PlatformBadge platform={p} />
              {on && <Check className="mr-1 h-3.5 w-3.5 text-primary" aria-hidden />}
            </button>
          );
        })}
      </div>
      {notes.length > 0 && <p className={clsx("text-xs", wrong ? "text-destructive" : "text-muted-foreground")}>{notes.join(" ")}</p>}
      {value.length > 1 && <p className="text-xs text-muted-foreground">One idea, written separately for each platform. You get one post for each.</p>}
    </div>
  );
}
