import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { DEFAULT_META_GRAPH_VERSION, listMetaInstagramAccounts, listMetaPages } from "@growth-os/social";
import { supabaseCredentialStore } from "@growth-os/db";
import { withOrg } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { socialProvider } from "@/lib/server-only/social";
import { audit } from "@/lib/api/audit";

const input = z.object({ pendingId: z.string().uuid(), targetId: z.string().min(1).max(128) }).strict();

/**
 * Step 3 of connecting Facebook or Instagram: the customer picked one Page or account. The choice must be one the Meta
 * login really granted (re-listed here, never trusted from the browser), and the pending step is used up exactly once.
 */
export const POST = withOrg({ feature: "publishing", level: "full", input }, async (ctx, i) => {
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    throw new AppError("FORBIDDEN", "Only owners and admins can connect channels.", 403);
  }
  const admin = createAdminClient();

  const { data, error } = await admin.rpc("meta_pending_get", { p_id: i.pendingId, p_org: ctx.orgId, p_user: ctx.user.id });
  if (error) {
    ctx.log.error("could not read pending meta selection", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not finish the connection. Please try again.", 500);
  }
  const row = data?.[0];
  if (!row) throw new AppError("VALIDATION_ERROR", "That selection session expired or is no longer valid. Please connect again.", 410);

  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) throw new AppError("INTERNAL_ERROR", "Meta app credentials are not configured.", 500);
  const graphVersion = process.env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;

  // Only these two are ever stored by meta_pending_create; anything else would be a corrupt row.
  if (row.platform !== "instagram" && row.platform !== "facebook") {
    throw new AppError("VALIDATION_ERROR", "That selection is no longer valid. Please connect again.", 410);
  }
  const platform: "facebook" | "instagram" = row.platform;

  let providerAccountId: string;
  let displayName: string;
  let accessToken: string;
  let scopes: string[];

  if (platform === "instagram") {
    const res = await listMetaInstagramAccounts({ fetch: (u, init) => fetch(u, init), graphVersion, appSecret, systemUserToken: row.user_token });
    const chosen = res.accounts.find((a) => a.id === i.targetId);
    if (!chosen) throw new AppError("VALIDATION_ERROR", "That Instagram account is not available to this login.", 400);
    providerAccountId = chosen.id;
    displayName = chosen.username ? `@${chosen.username}` : chosen.id;
    accessToken = row.user_token;
    scopes = [];
  } else {
    const res = await listMetaPages({ fetch: (u, init) => fetch(u, init), graphVersion, appSecret, userToken: row.user_token });
    const chosen = res.pages.find((p) => p.id === i.targetId);
    if (!chosen) throw new AppError("VALIDATION_ERROR", "That Facebook Page is not available, or does not allow posting.", 400);
    providerAccountId = chosen.id;
    displayName = chosen.name;
    accessToken = chosen.accessToken;
    scopes = ["pages_show_list", "pages_manage_posts", "pages_read_engagement"];
  }

  // Use up the pending step now (and with it the Meta login token). Two clicks cannot both get past this.
  const { data: claimed, error: claimErr } = await admin.rpc("meta_pending_claim", { p_id: i.pendingId, p_org: ctx.orgId, p_user: ctx.user.id });
  if (claimErr) {
    ctx.log.error("could not claim pending meta selection", { error: claimErr.message });
    throw new AppError("INTERNAL_ERROR", "Could not finish the connection. Please try again.", 500);
  }
  if (!claimed) throw new AppError("VALIDATION_ERROR", "That selection was already used. Please connect again if you need to.", 409);

  const providerName = socialProvider().name;
  // Update first: reconnecting an existing account must not count against the plan limit again.
  const { data: existing } = await admin
    .from("social_accounts")
    .select("id, brand_id")
    .eq("org_id", ctx.orgId)
    .eq("provider", providerName)
    .eq("provider_account_id", providerAccountId)
    .maybeSingle();

  const fields = { display_name: displayName.slice(0, 200), avatar_url: null, status: "active" as const, last_checked_at: null, connected_by: ctx.user.id };
  const { data: written, error: writeErr } = existing
    ? await admin.from("social_accounts").update(fields).eq("id", existing.id).eq("org_id", ctx.orgId).select("id").single()
    : await admin
        .from("social_accounts")
        .insert({ org_id: ctx.orgId, brand_id: row.brand_id, provider: providerName, provider_account_id: providerAccountId, platform, ...fields })
        .select("id")
        .single();
  if (writeErr || !written) {
    const limit = Boolean(writeErr?.message.includes("Plan limit"));
    throw new AppError(limit ? "FORBIDDEN" : "INTERNAL_ERROR", limit ? "Your plan's channel limit is reached." : "Could not save the connected channel.", limit ? 403 : 500);
  }

  // An account without its login cannot post: on failure a new account is removed again and an existing one is flagged.
  try {
    await supabaseCredentialStore(admin).save(written.id, { accessToken, refreshToken: null, expiresAt: null, scopes }, { replace: true });
  } catch (e) {
    ctx.log.error("could not store channel login", { error: e instanceof Error ? e.message : String(e) });
    if (existing) await admin.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", existing.id).eq("org_id", ctx.orgId);
    else await admin.from("social_accounts").delete().eq("id", written.id).eq("org_id", ctx.orgId);
    throw new AppError("INTERNAL_ERROR", "Could not store the channel login.", 500);
  }

  await audit({ userId: ctx.user.id, orgId: ctx.orgId }, existing ? "channel.reconnected" : "channel.connected", { type: "social_account", id: providerAccountId }, { platform });
  // An account already connected under another brand stays there: say so.
  const otherBrandId = existing && existing.brand_id !== row.brand_id ? existing.brand_id : null;
  return { ok: true, platform, accountId: providerAccountId, displayName, otherBrandId };
});
