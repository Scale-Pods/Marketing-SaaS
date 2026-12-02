"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { STUDIO_STYLES, type StudioStyle } from "@growth-os/shared";

interface StudioLookPickerProps {
  value: string;
  onChange: (style: StudioStyle) => void;
  disabled?: boolean;
}

const INITIAL_COUNT = 6;

export function StudioLookPicker({
  value,
  onChange,
  disabled,
}: StudioLookPickerProps) {
  const [expanded, setExpanded] = useState(false);

  const visibleStyles = expanded
    ? STUDIO_STYLES
    : (() => {
        const head = STUDIO_STYLES.slice(0, INITIAL_COUNT);
        if (head.some((s) => s.id === value)) return head;
        const active = STUDIO_STYLES.find((s) => s.id === value);
        return active ? [active, ...head.slice(0, INITIAL_COUNT - 1)] : head;
      })();

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {visibleStyles.map((style) => {
          const selected = style.id === value;
          return (
            <button
              key={style.id}
              type="button"
              disabled={disabled}
              onClick={() => onChange(style)}
              aria-pressed={selected}
              className={`group flex min-h-[68px] items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${
                selected
                  ? "border-primary/60 bg-primary/10 text-foreground"
                  : "border-glass-border bg-fill-tertiary/35 text-foreground/90 hover:border-glass-border hover:bg-fill-tertiary/65"
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p
                  className={`truncate text-sm font-semibold ${
                    selected ? "text-primary" : "text-foreground"
                  }`}
                >
                  {style.label}
                </p>
                <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {style.bestFor}
                </p>
              </div>

              {selected && (
                <span className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary text-ctaText">
                  <Check className="h-3 w-3" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {STUDIO_STYLES.length > INITIAL_COUNT && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-fill-tertiary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Show fewer looks
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              Show all {STUDIO_STYLES.length} looks
            </>
          )}
        </button>
      )}
    </div>
  );
}
