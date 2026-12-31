import "server-only";
import { cache } from "react";
import type { PlanWork, StudioName } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";

/**
 * What has been made for these planned posts, keyed by planned post. Read once per page, with the person's own session.
 * `ids` is a comma-separated list, so that the bar and the page share one read. Throws when it could not be read.
 */
export const loadPlanWork = cache(async (ids: string): Promise<Map<string, PlanWork>> => {
  const work = new Map<string, PlanWork>();
  const list = ids.split(",").filter(Boolean);
  if (list.length === 0) return work;
  const { supabase, org } = await getAppContext();
  // A failed attempt that left nothing is not a start.
  const jobs = (table: "studio_jobs" | "carousel_jobs" | "video_jobs") =>
    supabase.from(table).select("id, created_at, plan_post_id").eq("org_id", org.id).in("plan_post_id", list).is("content_item_id", null).neq("status", "failed").limit(500);
  const [posts, pictures, carousels, videos] = await Promise.all([
    supabase.from("content_items").select("id, status, created_at, plan_post_id").eq("org_id", org.id).in("plan_post_id", list).neq("status", "archived").limit(500),
    jobs("studio_jobs"),
    jobs("carousel_jobs"),
    jobs("video_jobs"),
  ]);
  const of = (id: string) => {
    const known = work.get(id) ?? { posts: [], started: [] };
    work.set(id, known);
    return known;
  };
  if (posts.error) throw new Error(posts.error.message);
  for (const p of posts.data) of(p.plan_post_id!).posts.push({ id: p.id, status: p.status, created_at: p.created_at });
  const started: [StudioName, typeof pictures][] = [["picture", pictures], ["carousel", carousels], ["video", videos]];
  for (const [studio, res] of started) {
    if (res.error) throw new Error(res.error.message);
    for (const j of res.data) of(j.plan_post_id!).started.push({ studio, id: j.id, created_at: j.created_at });
  }
  return work;
});
