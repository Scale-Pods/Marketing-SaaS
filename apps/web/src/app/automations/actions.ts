"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, DM_MAX_LENGTH, composeDm, instagramPostLink, type Logger } from "@growth-os/shared";
import { SocialError } from "@growth-os/social";
import { withOrgAction } from "@/lib/api/with-org";
import { socialProvider } from "@/lib/server-only/social";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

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

const ruleFields = {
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
};

const fits = (v: { message: string; linkUrl: string | null }) => composeDm(v.message, v.linkUrl).length <= DM_MAX_LENGTH;
const tooLong = { message: `The message and link together can be at most ${DM_MAX_LENGTH} characters.`, path: ["message"] };

/** Either a post published from here, or an automation that already exists (the only way to edit a pasted-link one). */
const rules = z
  .object({ postId: z.string().uuid().nullable(), automationId: z.string().uuid().nullable(), ...ruleFields })
  .strict()
  .refine(fits, tooLong)
  .refine((v) => Boolean(v.postId) !== Boolean(v.automationId), { message: "Pick a post first.", path: ["postId"] });

const linkRules = z
  .object({ accountId: z.string().uuid(), postUrl: z.string().trim().min(1).max(500), ...ruleFields })
  .strict()
  .refine(fits, tooLong);

/**
 * One automation per post: create it, or change the one it already has. The database decides the brand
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

  const lookup = ctx.supabase.from("comment_automations").select("id").eq("org_id", ctx.orgId);
  const { data: existing, error: findErr } = await (input.automationId ? lookup.eq("id", input.automationId) : lookup.eq("scheduled_post_id", input.postId!)).maybeSingle();
  if (findErr) throw refused(ctx.log, findErr);
  if (input.automationId && !existing) throw new AppError("NOT_FOUND", "That automation was not found. Reload and try again.", 404);

  const { data, error } = existing
    ? await ctx.supabase.from("comment_automations").update(values).eq("id", existing.id).eq("org_id", ctx.orgId).select("id").maybeSingle()
    : await ctx.supabase
        .from("comment_automations")
        .insert({ org_id: ctx.orgId, scheduled_post_id: input.postId!, ...values })
        .select("id")
        .maybeSingle();
  if (error) throw refused(ctx.log, error);
  if (!data) throw new AppError("NOT_FOUND", "That automation was not found. Reload and try again.", 404);

  revalidatePath("/automations");
  return { id: data.id, created: !existing };
});

/**
 * An automation on a post that is already on Instagram: the server finds it on the connected account by the link,
 * so only a real post of that account can be watched. Permission: leads edit (checked above), and the account must
 * belong to this workspace (read with the person's own session, and checked again by the database).
 */
export const trackPostAction = withOrgAction({ feature: "leads", level: "edit", input: linkRules }, async (ctx, input) => {
  const link = instagramPostLink(input.postUrl);
  if (!link) throw new AppError("VALIDATION_ERROR", "Paste the link of an Instagram post or reel, like https://www.instagram.com/p/…", 400);

  const { data: account, error: accountErr } = await ctx.supabase
    .from("social_accounts")
    .select("id, provider_account_id, display_name, platform, status")
    .eq("org_id", ctx.orgId)
    .eq("id", input.accountId)
    .maybeSingle();
  if (accountErr) throw refused(ctx.log, accountErr);
  if (!account || account.platform !== "instagram") throw new AppError("NOT_FOUND", "That Instagram account was not found.", 404);
  if (account.status !== "active") throw new AppError("VALIDATION_ERROR", "Reconnect this Instagram account first, in Channels.", 400);

  let found: Awaited<ReturnType<ReturnType<typeof socialProvider>["findPost"]>>;
  try {
    found = await socialProvider().findPost({ socialAccountId: account.id, providerAccountId: account.provider_account_id, platform: "instagram", shortcode: link.shortcode });
  } catch (e) {
    if (e instanceof SocialError) {
      ctx.log.warn("post lookup refused", { code: e.code, detail: e.detail });
      throw new AppError("VALIDATION_ERROR", e.message, 400);
    }
    throw e;
  }
  if (!found) {
    throw new AppError("NOT_FOUND", `That post was not found on ${account.display_name}. Use a post or reel from this account (the newest 500 are searched).`, 404);
  }

  const { data, error } = await createAdminClient().rpc("track_instagram_post", {
    p_org: ctx.orgId,
    p_user: ctx.user.id,
    p_account: account.id,
    p_post_id: found.providerPostId,
    p_url: link.url,
    p_caption: found.caption,
    p_keywords: input.keywords,
    p_close: input.closeMatches,
    p_message: input.message,
    p_link: input.linkUrl,
    p_reply: input.publicReply,
  });
  if (error || !data) throw refused(ctx.log, error ?? { message: "no id returned" });

  revalidatePath("/automations");
  return { id: data as string };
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
