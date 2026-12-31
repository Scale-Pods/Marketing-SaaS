import "server-only";
import { getAppContext } from "@/lib/app-context";

/** Where a post sits in its plan. */
export interface PlanPlace {
  strategyId: string;
  /** From 1. */
  number: number;
  total: number;
  /** YYYY-MM-DD, or null for any day. */
  day: string | null;
}

/** The places of these planned posts, keyed by planned post. Throws when they could not be read. */
export async function loadPlanPlaces(ids: readonly (string | null | undefined)[]): Promise<Map<string, PlanPlace>> {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (wanted.length === 0) return new Map();
  const { supabase, org } = await getAppContext();
  const mine = await supabase.from("plan_posts").select("id, strategy_id, position, scheduled_date").eq("org_id", org.id).in("id", wanted);
  if (mine.error) throw new Error(`The plan could not be loaded: ${mine.error.message}`);
  const plans = [...new Set(mine.data.map((p) => p.strategy_id))];
  const sizes = await Promise.all(
    plans.map(async (id) => {
      const res = await supabase.from("plan_posts").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("strategy_id", id);
      if (res.error) throw new Error(`The plan could not be loaded: ${res.error.message}`);
      return [id, res.count ?? 0] as const;
    }),
  );
  const total = new Map(sizes);
  return new Map(mine.data.map((p) => [p.id, { strategyId: p.strategy_id, number: p.position + 1, total: total.get(p.strategy_id) ?? 0, day: p.scheduled_date }]));
}
