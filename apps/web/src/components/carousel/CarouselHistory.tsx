"use client";

import { formatDistanceToNow } from "date-fns";
import { Clapperboard } from "lucide-react";
import type { CarouselJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";

interface CarouselHistoryProps {
  carousels: CarouselJob[];
  selectedId: string | null;
  signedUrls: Record<string, string>;
  onSelect: (carousel: CarouselJob) => void;
}

const STATUS_META: Record<
  CarouselJob["status"],
  { label: string; tone: BadgeTone }
> = {
  drafting: { label: "Drafting", tone: "blue" },
  draft_ready: { label: "Slides ready", tone: "blue" },
  rendering: { label: "Rendering", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

export function CarouselHistory({
  carousels,
  selectedId,
  signedUrls,
  onSelect,
}: CarouselHistoryProps) {
  if (carousels.length === 0) {
    return (
      <EmptyState
        icon={<Clapperboard className="h-5 w-5" />}
        title="No carousels yet"
        hint="Your last 20 carousels for this brand will appear here."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold tracking-tight text-foreground">
          Recent carousels ({carousels.length})
        </h2>
        <span className="text-xs text-muted-foreground">Click to reopen</span>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {carousels.map((c) => {
          const first = c.outputs?.slides?.[0];
          const thumbPath = first ? first.thumb_path ?? first.png_path : null;
          const thumbUrl = thumbPath ? signedUrls[thumbPath] : undefined;
          const meta = STATUS_META[c.status];
          const selected = c.id === selectedId;

          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelect(c)}
              className="group text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-2xl"
            >
              <Card
                className={`flex h-full flex-col justify-between gap-3 bg-gradient-to-b from-card to-card/90 p-4 transition-all duration-200 ${
                  selected
                    ? "border-primary ring-1 ring-primary/40 shadow-md"
                    : "hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-fill-tertiary">
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={c.topic}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Clapperboard className="h-5 w-5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:text-primary transition-colors">
                      {c.topic}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {c.slide_count} slides · {c.aspect_ratio}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-xs">
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                  <span className="text-muted-foreground">
                    {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}
                  </span>
                </div>
              </Card>
            </button>
          );
        })}
      </div>
    </div>
  );
}
