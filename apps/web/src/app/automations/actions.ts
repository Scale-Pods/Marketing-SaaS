"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, DM_MAX_LENGTH, composeDm, type Logger } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

/** Turn a database refusal into a message the person can act on. */
function refused(log: Logger, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", "You do not have permission to change comment automations.", 403);
  if (error.code === "P0001") {
    const limit = error.message.startsWith("Plan limit");
    return new AppError(limit ? "PLAN_LIMIT_EXCEEDED" : "VALIDATION_ERROR", error.message, limit ? 402 : 400);
  }
  if (error.code === "23505") return new AppError("VALIDATION_ERROR", "That post already has an automation. Reload and edit it.", 409);
  if (error.code === "23514") return new AppError("VALIDATION_ERROR", "Check the keywords, message, link and reply, then save again.", 400);
  log.error("comment automation write failed", { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Could not save the automation. Please try again.", 500);
}

const rules = z
  .object({
    postId: z.string().uuid(),
    keywords: z.array(z.string().trim().min(1).max(50)).min(1).max(20),
    closeMatches: z.boolean(),
    message: z.string().trim().min(1).max(900),
    linkUrl: z
      .string()
      .trim()
      .max(500)
      .regex(/^https:\/\/\S+$/, "Use a full link that starts with https://")
      .nullable(),
    publicReply: z.string().trim().min(1).max(300).nullable(),
  })
  .strict()
  .refine((v) => composeDm(v.message, v.linkUrl).length <= DM_MAX_LENGTH, {
    message: `The message and link together can be at most ${DM_MAX_LENGTH} characters.`,
    path: ["message"],
  });

/**
 * One automation per post: create it, or change the one the post already has. The database decides the brand
 * and channel from the post, checks it is a published Instagram post, and enforces the plan limit.
 */
export const saveAutomationAction = withOrgAction({ feature: "leads", level: "edit", input: rules }, async (ctx, input) => {
  const values = {
    keywords: input.keywords,
    close_matches: input.closeMatches,
    message: input.message,
    link_url: input.linkUrl,
    public_reply: input.publicReply,
  };

  const { data: existing, error: findErr } = await ctx.supabase
    .from("comment_automations")
    .select("id")
    .eq("org_id", ctx.orgId)
    .eq("scheduled_post_id", input.postId)
    .maybeSingle();
  if (findErr) throw refused(ctx.log, findErr);

  const { data, error } = existing
    ? await ctx.supabase.from("comment_automations").update(values).eq("id", existing.id).eq("org_id", ctx.orgId).select("id").maybeSingle()
    : await ctx.supabase
        .from("comment_automations")
        .insert({ org_id: ctx.orgId, scheduled_post_id: input.postId, ...values })
        .select("id")
        .maybeSingle();
  if (error) throw refused(ctx.log, error);
  if (!data) throw new AppError("NOT_FOUND", "That automation was not found. Reload and try again.", 404);

  revalidatePath("/automations");
  return { id: data.id, created: !existing };
});

export const toggleAutomationAction = withOrgAction(
  { feature: "leads", level: "edit", input: z.object({ automationId: z.string().uuid(), enabled: z.boolean() }).strict() },
  async (ctx, input) => {
    const { data, error } = await ctx.supabase
      .from("comment_automations")
      .update({ enabled: input.enabled })
      .eq("id", input.automationId)
      .eq("org_id", ctx.orgId)
      .select("id")
      .maybeSingle();
    if (error) throw refused(ctx.log, error);
    if (!data) throw new AppError("NOT_FOUND", "That automation was not found in this workspace.", 404);
    revalidatePath("/automations");
    return { enabled: input.enabled };
  },
);
