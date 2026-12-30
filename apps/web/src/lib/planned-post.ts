import type { Strategy } from "@growth-os/db";

/** A planned post a studio was opened for. */
export interface PlannedPick {
  strategyId: string;
  index: number;
  brandId: string;
}

/** Reads ?strategy=&item= against the plans already loaded for this workspace. Anything else is ignored. */
export function pickPlanned(strategies: readonly Strategy[], strategyId: string | undefined, item: string | undefined): PlannedPick | null {
  const strategy = strategies.find((s) => s.id === strategyId);
  const index = Number(item ?? 0);
  return strategy && Number.isInteger(index) && strategy.content_calendar?.[index] ? { strategyId: strategy.id, index, brandId: strategy.brand_id } : null;
}
