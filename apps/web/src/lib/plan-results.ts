import "server-only";
import type { GoalResults } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";

/**
 * What the published posts made from these content items have reached, as the networks report it. Null when none has numbers
 * yet, or this person may not see results. A number a network does not report counts as nothing, never as a guess.
 */
export async function loadPlanResults(itemIds: string[]): Promise<GoalResults | null> {
  if (itemIds.length === 0) return null;
  const { supabase, org } = await getAppContext();
  const sent = await supabase.from("scheduled_posts").select("id").eq("org_id", org.id).in("content_item_id", itemIds).eq("status", "published").limit(500);
  if (sent.error) throw new Error(sent.error.message);
  if (sent.data.length === 0) return null;
  const numbers = await supabase.from("post_analytics").select("reach, likes, comments, shares, saves, clicks").eq("org_id", org.id).in("scheduled_post_id", sent.data.map((p) => p.id));
  if (numbers.error) throw new Error(numbers.error.message);
  const rows = numbers.data ?? [];
  const sum = (of: (r: (typeof rows)[number]) => number | null) => rows.reduce((n, r) => n + (of(r) ?? 0), 0);
  return rows.length === 0
    ? null
    : { posts: rows.length, reach: sum((r) => r.reach), clicks: sum((r) => r.clicks), engagement: sum((r) => r.likes) + sum((r) => r.comments) + sum((r) => r.shares) + sum((r) => r.saves) };
}
