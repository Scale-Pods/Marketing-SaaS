"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

/**
 * "Refresh now": mark the brand's channels as due. The worker picks them up within a minute. The database
 * checks the permission again and limits how often each channel can be asked.
 */
export const refreshAnalyticsAction = withOrgAction(
  { feature: "analytics", level: "edit", input: z.object({ brandId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { data: brand, error: brandErr } = await ctx.supabase.from("brands").select("id").eq("id", input.brandId).eq("org_id", ctx.orgId).maybeSingle();
    if (brandErr) throw new AppError("INTERNAL_ERROR", "Could not check that brand. Please try again.", 500);
    if (!brand) throw new AppError("NOT_FOUND", "That brand was not found in this workspace.", 404);

    const { data, error } = await ctx.supabase.rpc("request_analytics_refresh", { p_brand: brand.id });
    if (error) {
      if (error.code === "42501") throw new AppError("FORBIDDEN", error.message, 403);
      if (error.code === "P0001") throw new AppError("VALIDATION_ERROR", error.message, 400);
      ctx.log.error("analytics refresh request failed", { error: error.message, code: error.code });
      throw new AppError("INTERNAL_ERROR", "Could not ask for new numbers. Please try again.", 500);
    }
    revalidatePath("/analytics");
    return { queued: data ?? 0 };
  },
);
