import type { CarouselJob } from "@growth-os/db";
import type { HistoryRow } from "@/components/history/HistoryDrawer";
import type { BadgeTone } from "@/components/ui/Badge";

export const CAROUSEL_STATUS: Record<CarouselJob["status"], { label: string; tone: BadgeTone }> = {
  drafting: { label: "Drafting", tone: "blue" },
  draft_ready: { label: "Draft", tone: "grey" },
  rendering: { label: "Rendering", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

/** The brand's carousels, as rows for the History panel. */
export const carouselRows = (carousels: CarouselJob[], signedUrls: Record<string, string>): HistoryRow[] =>
  carousels.map((c) => {
    const path = c.outputs?.slides?.[0]?.thumb_path;
    return {
      id: c.id,
      title: c.topic,
      at: c.created_at,
      status: CAROUSEL_STATUS[c.status],
      note: c.status === "rendering" && c.progress?.total ? `${c.progress.done ?? 0}/${c.progress.total} slides` : `${c.slide_count} slides`,
      thumb: path ? (signedUrls[path] ?? null) : null,
    };
  });
