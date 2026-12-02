"use client";

import { formatDistanceToNow } from "date-fns";
import { Image as ImageIcon, Layers } from "lucide-react";
import { getStudioStyle } from "@growth-os/shared";
import type { StudioJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";

interface StudioHistoryProps {
  jobs: StudioJob[];
  selectedId: string | null;
  signedUrls: Record<string, string>;
  onSelect: (job: StudioJob) => void;
}

const STATUS_META: Record<
  StudioJob["status"],
  { label: string; tone: BadgeTone }
> = {
  drafting: { label: "Drafting", tone: "blue" },
  draft_ready: { label: "Brief ready", tone: "blue" },
  generating: { label: "Generating", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

export function StudioHistory({
  jobs,
  selectedId,
  signedUrls,
  onSelect,
}: StudioHistoryProps) {
  if (jobs.length === 0) {
    return (
      <EmptyState
        icon={<ImageIcon className="h-5 w-5" />}
        title="No studio posts yet"
        hint="Your last 20 studio jobs for this brand will appear here so you can reopen or edit them anytime."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold tracking-tight text-foreground">
          Recent studio jobs ({jobs.length})
        </h2>
        <span className="text-xs text-muted-foreground">Click any item to reopen</span>
      </div>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {jobs.map((job) => {
          const thumbPath =
            job.outputs?.[0]?.thumb_path ??
            job.outputs?.[0]?.path ??
            job.slides?.find((s) => s.output)?.output?.thumb_path ??
            job.slides?.find((s) => s.output)?.output?.path;
          const thumbUrl = thumbPath ? signedUrls[thumbPath] : undefined;
          const look = getStudioStyle(job.style_id);
          const meta = STATUS_META[job.status];
          const selected = job.id === selectedId;

          return (
            <button
              key={job.id}
              type="button"
              onClick={() => onSelect(job)}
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
                  <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-glass-border bg-fill-tertiary">
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={job.topic}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : job.post_type === "carousel" ? (
                      <Layers className="h-5 w-5 text-muted-foreground" />
                    ) : (
                      <ImageIcon className="h-5 w-5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:text-primary transition-colors">
                      {job.topic}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {look?.label ?? job.style_id}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-glass-border pt-2.5 text-xs">
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                  <span className="text-muted-foreground">
                    {formatDistanceToNow(new Date(job.created_at), { addSuffix: true })}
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
