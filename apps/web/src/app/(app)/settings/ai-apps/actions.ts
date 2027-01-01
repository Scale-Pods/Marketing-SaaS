"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { audit } from "@/lib/api/audit";
import { withOrgAction } from "@/lib/api/with-org";

const MEMBER = { feature: "brand", level: "none" } as const;

/** One's own, or a teammate's for an owner or admin: the database decides. Its keys stop working at once. */
export const removeAiAppAction = withOrgAction({ ...MEMBER, input: z.object({ id: z.string().uuid() }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("ai_app_remove", { p_connection: i.id });
  if (error) throw new AppError("INTERNAL_ERROR", "Could not remove the app. Please try again.", 500, error.message);
  if (!data) throw new AppError("NOT_FOUND", "That app was not found. It may have been removed already.", 404);
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "ai_app.removed", { type: "ai_app", id: i.id }, { app: data });
  revalidatePath("/settings/ai-apps");
  return { name: data };
});

export const allowAiAppsAction = withOrgAction({ ...MEMBER, input: z.object({ on: z.boolean() }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("ai_apps_allow", { p_org: ctx.orgId, p_on: i.on });
  if (error) throw error.code === "42501" ? new AppError("FORBIDDEN", error.message, 403) : new AppError("INTERNAL_ERROR", "Could not change this. Please try again.", 500, error.message);
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, i.on ? "ai_app.switched_on" : "ai_app.switched_off");
  revalidatePath("/settings/ai-apps");
  return { on: i.on };
});
