import { z } from "zod";
import { AppError } from "@growth-os/shared";
import {
  DEFAULT_META_GRAPH_VERSION,
  listMetaInstagramAccounts,
  listMetaPages,
} from "@growth-os/social";
import { supabaseCredentialStore } from "@growth-os/db";
import { withOrg } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { audit } from "@/lib/api/audit";

const input = z
  .object({
    pendingId: z.string().uuid(),
    targetId: z.string().min(1).max(128),
  })
  .strict();

export const POST = withOrg({ feature: "publishing", level: "full", input }, async (ctx, i) => {
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    throw new AppError("FORBIDDEN", "Only owners and admins can connect channels.", 403);
  }

  const admin = createAdminClient();
  const { data: pending, error: pendErr } = await admin
    .from("oauth_pending_pages" as never)
    .select("id, org_id, user_id, brand_id, platform, user_token_secret_id, expires_at")
    .eq("id", i.pendingId)
    .maybeSingle();

  const row = pending as {
    id: string;
    org_id: string;
    user_id: string;
    brand_id: string;
    platform: string;
    user_token_secret_id: string;
    expires_at: string;
  } | null;

  if (pendErr || !row || row.user_id !== ctx.user.id || row.org_id !== ctx.orgId) {
    throw new AppError("NOT_FOUND", "That selection session is no longer valid.", 404);
  }
  if (row.platform !== "facebook" && row.platform !== "instagram") {
    throw new AppError("VALIDATION_ERROR", "That selection session does not match a Meta flow.", 400);
  }
  if (new Date(row.expires_at) <= new Date()) {
    throw new AppError("VALIDATION_ERROR", "That selection session expired. Please connect again.", 410);
  }

  const { data: token, error: secErr } = await admin.rpc(
    "meta_pending_load_secret" as never,
    { p_secret_id: row.user_token_secret_id } as never,
  );
  if (secErr || typeof token !== "string" || !token) {
    throw new AppError("VALIDATION_ERROR", "That selection session expired. Please connect again.", 410);
  }

  // Atomically claim & delete the pending row (after-delete trigger cleans up Vault secret)
  const { data: claimed } = await admin
    .from("oauth_pending_pages" as never)
    .delete()
    .eq("id", row.id)
    .eq("user_id", ctx.user.id)
    .eq("platform", row.platform)
    .select("id")
    .maybeSingle();

  if (!claimed) {
    throw new AppError("VALIDATION_ERROR", "That selection session was already used.", 409);
  }

  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) {
    throw new AppError("INTERNAL_ERROR", "Meta app credentials are not configured.", 500);
  }
  const graphVersion = process.env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;

  let providerAccountId: string;
  let displayName: string;
  let accessToken: string;
  let scopes: string[];

  if (row.platform === "instagram") {
    const res = await listMetaInstagramAccounts({
      fetch: (u, init) => fetch(u, init),
      graphVersion,
      appSecret,
      systemUserToken: token,
    });
    const chosen = res.accounts.find((a) => a.id === i.targetId);
    if (!chosen) {
      throw new AppError("VALIDATION_ERROR", "That Instagram account is not assigned to this login session.", 400);
    }
    providerAccountId = chosen.id;
    displayName = chosen.username ? `@${chosen.username}` : chosen.id;
    accessToken = token;
    scopes = [];
  } else {
    const res = await listMetaPages({
      fetch: (u, init) => fetch(u, init),
      graphVersion,
      appSecret,
      userToken: token,
    });
    const chosen = res.pages.find((p) => p.id === i.targetId);
    if (!chosen) {
      throw new AppError("VALIDATION_ERROR", "That Facebook Page is not available or lacks content-creation permission.", 400);
    }
    providerAccountId = chosen.id;
    displayName = chosen.name;
    accessToken = chosen.accessToken;
    scopes = ["pages_show_list", "pages_manage_posts", "pages_read_engagement"];
  }

  const { data: existing } = await admin
    .from("social_accounts")
    .select("id")
    .eq("org_id", row.org_id)
    .eq("provider", "direct")
    .eq("provider_account_id", providerAccountId)
    .maybeSingle();

  const fields = {
    display_name: displayName.slice(0, 200),
    avatar_url: null,
    status: "active" as const,
    last_checked_at: null,
    connected_by: ctx.user.id,
  };

  const { data: written, error: writeErr } = existing
    ? await admin
        .from("social_accounts")
        .update(fields)
        .eq("id", existing.id)
        .eq("org_id", row.org_id)
        .select("id")
        .single()
    : await admin
        .from("social_accounts")
        .insert({
          org_id: row.org_id,
          brand_id: row.brand_id,
          provider: "direct",
          provider_account_id: providerAccountId,
          platform: row.platform,
          ...fields,
        })
        .select("id")
        .single();

  if (writeErr || !written) {
    const limit = Boolean(writeErr?.message.includes("Plan limit"));
    throw new AppError(
      limit ? "FORBIDDEN" : "INTERNAL_ERROR",
      limit ? "Your plan's channel limit is reached." : "Could not save the connected channel.",
      limit ? 403 : 500,
    );
  }

  try {
    await supabaseCredentialStore(admin).save(
      written.id,
      { accessToken, refreshToken: null, expiresAt: null, scopes },
      { replace: true },
    );
  } catch {
    if (existing) {
      await admin
        .from("social_accounts")
        .update({ status: "needs_reconnect" })
        .eq("id", existing.id)
        .eq("org_id", row.org_id);
    } else {
      await admin.from("social_accounts").delete().eq("id", written.id).eq("org_id", row.org_id);
    }
    throw new AppError("INTERNAL_ERROR", "Could not store channel credentials.", 500);
  }

  await audit(
    { userId: ctx.user.id, orgId: row.org_id },
    existing ? "channel.reconnected" : "channel.connected",
    { type: "social_account", id: providerAccountId },
    { platform: row.platform },
  );

  return {
    ok: true,
    platform: row.platform,
    accountId: providerAccountId,
    displayName,
  };
});
