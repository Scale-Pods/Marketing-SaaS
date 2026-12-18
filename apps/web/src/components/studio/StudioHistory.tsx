"use client";

import { formatDistanceToNow } from "date-fns";
import { Image as ImageIcon, Layers } from "lucide-react";
import type { ModelInfo } from "@growth-os/ai";
import type { StudioJob } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";

interface StudioHistoryProps {
  jobs: StudioJob[];
  signedUrls: Record<string, string>;
  models: ModelInfo[];
  onSelect: (job: StudioJob) => void;
}

export const STUDIO_STATUS: Record<StudioJob["status"], { label: string; tone: BadgeTone }> = {
  drafting: { label: "Writing", tone: "blue" },
  draft_ready: { label: "Brief ready", tone: "blue" },
  generating: { label: "Generating", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

export const thumbPath = (job: StudioJob) => job.outputs?.[0]?.thumb_path ?? job.outputs?.[0]?.path ?? job.slides?.find((s) => s.output)?.output?.thumb_path ?? job.slides?.find((s) => s.output)?.output?.path;

/** Recent posts as tiles. Opening one shows it over the page, so the setup form underneath is left as it was. */
export function StudioHistory({ jobs, signedUrls, models, onSelect }: StudioHistoryProps) {
  if (jobs.length === 0) return null;
  return (
    <Card className="space-y-3 p-5">
      <h3 className="text-xs font-semibold text-foreground">Recent</h3>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
        {jobs.slice(0, 12).map((job) => {
          const path = thumbPath(job);
          const url = path ? signedUrls[path] : undefined;
          const status = STUDIO_STATUS[job.status];
          return (
            <button key={job.id} type="button" onClick={() => onSelect(job)} className="overflow-hidden rounded-xl border border-border bg-fill-tertiary text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <div className="flex aspect-square w-full items-center justify-center">
                {url ? (
                  <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : job.post_type === "carousel" ? (
                  <Layers className="h-5 w-5 text-muted-foreground" />
                ) : (
                  <ImageIcon className="h-5 w-5 text-muted-foreground" />
                )}
              </div>
              <div className="space-y-1 px-2.5 py-2">
                <div className="truncate text-xs font-medium text-foreground">{job.topic || "Untitled"}</div>
                <div className="flex flex-wrap gap-1">
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {job.post_type === "carousel" && <Badge tone="grey">Carousel</Badge>}
                </div>
                <div className="truncate text-[10px] text-muted-foreground">{formatDistanceToNow(new Date(job.created_at), { addSuffix: true })}</div>
                <div className="truncate text-[10px] text-muted-foreground">
                  {models.find((m) => m.id === job.model)?.label ?? job.model}
                  {job.cost_credits > 0 ? ` · ${job.cost_credits} ${job.cost_credits === 1 ? "credit" : "credits"}` : ""}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
