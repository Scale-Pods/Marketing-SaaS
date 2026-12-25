"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { SocialError, type SocialPlatform } from "@growth-os/social";
import { withOrgAction } from "@/lib/api/with-org";
import { socialProvider } from "@/lib/server-only/social";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

/**
 * "Check now": the same question the daily check asks, for one channel, on demand (owners and admins only). It only
 * ever flags a channel as needing a reconnect; a new login is what makes it active again.
 */
export const checkChannelAction = withOrgAction(
  { feature: "publishing", level: "full", input: z.object({ accountId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only owners and admins can check channels.", 403);
    // Row-level security returns only this workspace's channels.
    const { data: account, error } = await ctx.supabase
      .from("social_accounts")
      .select("id, provider, provider_account_id, platform, status")
      .eq("org_id", ctx.orgId)
      .eq("id", input.accountId)
      .maybeSingle();
    if (error) throw new AppError("INTERNAL_ERROR", "Could not check the channel. Please try again.", 500);
    if (!account || account.status === "disconnected") throw new AppError("NOT_FOUND", "That channel was not found in this workspace.", 404);

    const provider = socialProvider();
    if (account.provider !== provider.name) throw new AppError("VALIDATION_ERROR", "This channel was connected a different way. Reconnect it first.", 400);

    let working: boolean;
    try {
      const { status } = await provider.checkAccount(account.provider_account_id, { socialAccountId: account.id, platform: account.platform as SocialPlatform });
      working = status === "active";
    } catch (e) {
      // The platform could not be asked: that says nothing about the login, so nothing is changed.
      if (e instanceof SocialError) {
        ctx.log.warn("channel check could not run", { account_id: account.id, code: e.code });
        throw new AppError("VALIDATION_ERROR", `Could not check right now. ${e.message}`, 400);
      }
      throw e;
    }

    const { error: writeError } = await createAdminClient()
      .from("social_accounts")
      .update({ last_checked_at: new Date().toISOString(), ...(working ? {} : { status: "needs_reconnect" as const }) })
      .eq("id", account.id)
      .eq("org_id", ctx.orgId)
      .neq("status", "disconnected");
    if (writeError) {
      ctx.log.error("could not record the channel check", { account_id: account.id, error: writeError.message });
      throw new AppError("INTERNAL_ERROR", "Could not save the result. Please try again.", 500);
    }
    revalidatePath("/settings/channels");
    return { working };
  },
);
