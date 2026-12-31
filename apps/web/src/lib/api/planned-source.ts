import "server-only";
import { AppError } from "@growth-os/shared";
import type { OrgContext } from "@/lib/api/with-org";

/** The planned post a studio job is started for, read again here: the browser only names it. */
export async function plannedSource(ctx: OrgContext, brandId: string, postId: string) {
  const { data, error } = await ctx.supabase.from("plan_posts").select("id, strategy_id, position").eq("id", postId).eq("org_id", ctx.orgId).eq("brand_id", brandId).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "The plan could not be read. Please try again.", 500);
  if (!data) throw new AppError("NOT_FOUND", "That planned post is no longer in the plan. Open the plan and choose it again.", 404);
  return { plan_post_id: data.id, strategy_id: data.strategy_id, calendar_index: data.position };
}
