"use server";

import { z } from "zod";
import { AppError, TREND_PAGE_SIZE, TREND_RANGES, trendRangeBounds } from "@growth-os/shared";
import type { TrendSignal } from "@growth-os/db";
import { withOrgAction } from "@/lib/api/with-org";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** How many signal rows are read to count signals per source. Plenty for a screen of cards; a cap, not a promise. */
const COUNT_ROWS = 5000;

/**
 * One page of trend signals for a brand, with how many there are per source. The workspace comes from the session and
 * row-level security does the rest: the brand and run ids from the browser only narrow what the caller can already see.
 * "latest" is one scan (the newest finished one unless a run is named); the other ranges pool every scan in the window.
 */
export const listTrendSignalsAction = withOrgAction(
  {
    feature: "trends",
    level: "view",
    write: false,
    input: z
      .object({
        brandId: uuid,
        range: z.enum(TREND_RANGES),
        from: day.optional(),
        to: day.optional(),
        runId: uuid.optional(),
        source: z.string().min(1).max(40).optional(),
        offset: z.number().int().min(0).max(5000).default(0),
      })
      .strict(),
  },
  async (ctx, i) => {
    const bounds = trendRangeBounds(i.range, { from: i.from, to: i.to });
    if (!bounds) throw new AppError("VALIDATION_ERROR", "Choose a valid start date (and an end date that is not before it).", 400);

    let runId = i.runId;
    if (i.range === "latest" && !runId) {
      const { data: latest } = await ctx.supabase
        .from("trend_runs")
        .select("id")
        .eq("org_id", ctx.orgId)
        .eq("brand_id", i.brandId)
        .in("status", ["completed", "partial"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!latest) return { items: [] as TrendSignal[], hasMore: false, counts: {} as Record<string, number>, total: 0, runId: null as string | null };
      runId = latest.id;
    }

    const scoped = <T extends { eq: (c: string, v: string) => T; gte: (c: string, v: string) => T; lte: (c: string, v: string) => T }>(q: T): T => {
      let r = q.eq("org_id", ctx.orgId).eq("brand_id", i.brandId);
      if (runId) r = r.eq("run_id", runId);
      if (bounds.since) r = r.gte("created_at", bounds.since);
      if (bounds.until) r = r.lte("created_at", bounds.until);
      return r;
    };

    const pageQuery = scoped(ctx.supabase.from("trend_signals").select("*"));
    const filtered = i.source ? pageQuery.eq("source", i.source) : pageQuery;
    const { data, error } = await filtered
      .order("relevance_score", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(i.offset, i.offset + TREND_PAGE_SIZE);
    if (error) throw new AppError("INTERNAL_ERROR", "Could not load the trend signals.", 500);
    const rows = (data ?? []) as TrendSignal[];

    // Counts ignore the source filter, so the chips keep showing every source in this window.
    const { data: srcRows, error: countErr } = await scoped(ctx.supabase.from("trend_signals").select("source")).limit(COUNT_ROWS);
    if (countErr) throw new AppError("INTERNAL_ERROR", "Could not count the trend signals.", 500);
    const counts: Record<string, number> = {};
    for (const r of (srcRows ?? []) as { source: string }[]) counts[r.source] = (counts[r.source] ?? 0) + 1;

    return {
      items: rows.slice(0, TREND_PAGE_SIZE),
      hasMore: rows.length > TREND_PAGE_SIZE,
      counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      runId: runId ?? null,
    };
  },
);
