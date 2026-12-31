import type { CalendarItem, Strategy } from "@growth-os/db";

/** A planned post a studio was opened for. */
export interface PlannedPick {
  post: CalendarItem;
  strategyId: string;
  brandId: string;
}

/** Finds a planned post (?planned=, or the one a job was made for) in the plans already loaded for this workspace. */
export function pickPlanned(strategies: readonly Strategy[], postId: string | null | undefined): PlannedPick | null {
  if (!postId) return null;
  for (const s of strategies) {
    const post = s.content_calendar?.find((p) => p.id === postId);
    if (post) return { post, strategyId: s.id, brandId: s.brand_id };
  }
  return null;
}
