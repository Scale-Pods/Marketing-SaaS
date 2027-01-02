import { creditsText } from "@growth-os/shared";
import type { ModelInfo } from "@growth-os/ai";
import type { StudioJob } from "@growth-os/db";
import type { HistoryRow } from "@/components/history/HistoryDrawer";
import type { BadgeTone } from "@/components/ui/Badge";
import { thumbPath } from "@/lib/studio-thumb";

export const STUDIO_STATUS: Record<StudioJob["status"], { label: string; tone: BadgeTone }> = {
  drafting: { label: "Writing", tone: "blue" },
  draft_ready: { label: "Brief ready", tone: "blue" },
  generating: { label: "Generating", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

/** AI Studio's earlier posts, as rows for the History panel. */
export const studioRows = (jobs: StudioJob[], signedUrls: Record<string, string>, models: ModelInfo[]): HistoryRow[] =>
  jobs.map((job) => {
    const path = thumbPath(job);
    return {
      id: job.id,
      title: job.topic || "Untitled",
      at: job.created_at,
      status: STUDIO_STATUS[job.status],
      note: [job.post_type === "carousel" ? "Carousel" : null, models.find((m) => m.id === job.model)?.label ?? job.model, job.cost_credits > 0 ? creditsText(job.cost_credits) : null].filter(Boolean).join(" · "),
      thumb: path ? (signedUrls[path] ?? null) : null,
    };
  });
