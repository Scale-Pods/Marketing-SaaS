import { z } from "zod";
import { AppError } from "@growth-os/shared";
import {
  DEFAULT_META_GRAPH_VERSION,
  listMetaInstagramAccounts,
  listMetaPages,
} from "@growth-os/social";
import { withOrg } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

const input = z.object({ pendingId: z.string().uuid() }).strict();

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
    return { reason: "pending_invalid", pages: [], accounts: [] };
  }
  if (row.platform !== "facebook" && row.platform !== "instagram") {
    return { reason: "pending_invalid", pages: [], accounts: [] };
  }
  if (new Date(row.expires_at) <= new Date()) {
    return { reason: "pending_expired", pages: [], accounts: [] };
  }

  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) {
    throw new AppError("INTERNAL_ERROR", "Meta app credentials are not configured.", 500);
  }
  const graphVersion = process.env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;

  const { data: token, error: secErr } = await admin.rpc(
    "meta_pending_load_secret" as never,
    { p_secret_id: row.user_token_secret_id } as never,
  );
  if (secErr || typeof token !== "string" || !token) {
    return { reason: "pending_expired", pages: [], accounts: [] };
  }

  if (row.platform === "instagram") {
    const res = await listMetaInstagramAccounts({
      fetch: (u, init) => fetch(u, init),
      graphVersion,
      appSecret,
      systemUserToken: token,
    });
    return {
      platform: "instagram",
      accounts: res.accounts,
      ...(res.reason ? { reason: res.reason } : {}),
    };
  }

  const res = await listMetaPages({
    fetch: (u, init) => fetch(u, init),
    graphVersion,
    appSecret,
    userToken: token,
  });
  // Never return Page access tokens to the browser
  return {
    platform: "facebook",
    pages: res.pages.map((p) => ({ id: p.id, name: p.name, category: p.category })),
    ...(res.reason ? { reason: res.reason } : {}),
  };
});
