"use client";

import { formatDistanceToNow } from "date-fns";
import { clsx } from "clsx";
import type { CarouselJob } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

export const CAROUSEL_STATUS: Record<CarouselJob["status"], { label: string; tone: BadgeTone }> = {
  drafting: { label: "Drafting", tone: "blue" },
  draft_ready: { label: "Draft", tone: "grey" },
  rendering: { label: "Rendering", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

/** Every carousel of the brand, beside the one being worked on. */
export function CarouselHistory({ carousels, selectedId, onSelect }: { carousels: CarouselJob[]; selectedId: string | null; onSelect: (c: CarouselJob) => void }) {
  return (
    <ul className="space-y-2" aria-label="Carousels">
      {carousels.map((c) => {
        const status = CAROUSEL_STATUS[c.status];
        const selected = c.id === selectedId;
        return (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onSelect(c)}
              aria-current={selected ? "true" : undefined}
              className={clsx("card w-full p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", selected && "ring-2 ring-primary")}
            >
              <span className="line-clamp-2 text-xs text-foreground">{c.topic}</span>
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <Badge tone={status.tone}>{status.label}</Badge>
                {c.status === "rendering" && Boolean(c.progress?.total) && (
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    {c.progress.done ?? 0}/{c.progress.total}
                  </span>
                )}
                <span className="ml-auto text-[10px] text-muted-foreground">{formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
