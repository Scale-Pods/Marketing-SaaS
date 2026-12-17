import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrg } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { socialProvider } from "@/lib/server-only/social";
import { audit } from "@/lib/api/audit";

const input = z.object({ accountId: z.string().uuid() }).strict();

/**
 * Disconnect a channel (owners and admins only). The platform is told to drop our access (best effort), our stored
 * login is deleted for good, and the channel is marked disconnected. The account row and its post history stay, so
 * reports keep working and the same account can be reconnected later. Posts still waiting for this channel will fail
 * with a clear "reconnect" reason instead of being posted.
 */
export const POST = withOrg({ feature: "publishing", level: "full", input }, async (ctx, i) => {
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    throw new AppError("FORBIDDEN", "Only owners and admins can disconnect channels.", 403);
  }
  // RLS only returns accounts of the caller's own workspace.
  const { data: account } = await ctx.supabase
    .from("social_accounts")
    .select("id, provider, provider_account_id, platform, status")
    .eq("id", i.accountId)
    .eq("org_id", ctx.orgId)
    .maybeSingle();
  if (!account) throw new AppError("NOT_FOUND", "That channel was not found in this workspace.", 404);

  const provider = socialProvider();
  if (provider.revokeAccount && account.provider === provider.name) {
    try {
      await provider.revokeAccount({ socialAccountId: account.id, providerAccountId: account.provider_account_id, platform: account.platform });
    } catch (e) {
      // The platform may be down or the login already dead. We still remove our copy below.
      ctx.log.warn("could not revoke access at the platform", { account_id: account.id, error: e instanceof Error ? e.message : String(e) });
    }
  }

  const admin = createAdminClient();
  const { error: credErr } = await admin.from("social_account_credentials").delete().eq("social_account_id", account.id).eq("org_id", ctx.orgId);
  if (credErr) {
    ctx.log.error("could not delete channel login", { account_id: account.id, error: credErr.message });
    throw new AppError("INTERNAL_ERROR", "Could not disconnect the channel. Please try again.", 500);
  }
  const { error } = await admin.from("social_accounts").update({ status: "disconnected" }).eq("id", account.id).eq("org_id", ctx.orgId);
  if (error) {
    ctx.log.error("could not mark channel disconnected", { account_id: account.id, error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not disconnect the channel. Please try again.", 500);
  }
  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, "channel.disconnected", { type: "social_account", id: account.provider_account_id }, { platform: account.platform });
  return { ok: true };
});
