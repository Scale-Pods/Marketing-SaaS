"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

// Owners and admins change what a teammate can do. The database decides who may (can_manage_feature_access and
// can_modify_membership): an admin cannot touch an owner or another admin, and nobody can edit themselves.
const FEATURES = [
  "brand", "intelligence", "competitors", "trends", "trend_alerts", "strategy", "content_factory",
  "studio", "carousel_studio", "video_studio", "review", "board", "calendar", "publishing", "blog",
  "analytics", "leads", "team",
] as const;

export const setFeatureLevelAction = withOrgAction(
  {
    feature: "team",
    level: "edit",
    input: z
      .object({
        userId: z.string().uuid(),
        feature: z.enum(FEATURES),
        level: z.enum(["none", "view", "edit", "full"]),
      })
      .strict(),
  },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase
      .from("feature_access")
      .upsert({ org_id: ctx.orgId, user_id: i.userId, feature: i.feature, level: i.level }, { onConflict: "org_id,user_id,feature" })
      .select("user_id");
    if (error || !data?.length) {
      if (error && error.code !== "42501") ctx.log.error("set feature level failed", { error: error.message });
      throw new AppError("FORBIDDEN", "You are not allowed to change that person's access.", 403);
    }
    revalidatePath("/settings/team", "layout");
    return {};
  },
);

export const setMemberCreditCapAction = withOrgAction(
  {
    feature: "team",
    level: "edit",
    input: z.object({ userId: z.string().uuid(), monthlyCap: z.number().int().min(0).max(10_000_000).nullable() }).strict(),
  },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase
      .from("memberships")
      .update({ monthly_credit_cap: i.monthlyCap })
      .eq("org_id", ctx.orgId)
      .eq("user_id", i.userId)
      .select("user_id");
    if (error || !data?.length) {
      if (error && error.code !== "42501") ctx.log.error("set credit cap failed", { error: error.message });
      throw new AppError("FORBIDDEN", "You are not allowed to change that person's credit cap.", 403);
    }
    revalidatePath("/settings/team", "layout");
    return {};
  },
);
