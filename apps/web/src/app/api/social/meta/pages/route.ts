import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { DEFAULT_META_GRAPH_VERSION, listMetaInstagramAccounts, listMetaPages } from "@growth-os/social";
import { withOrg } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

const input = z.object({ pendingId: z.string().uuid() }).strict();

/**
 * The Pages (or Instagram accounts) a customer can choose from, after approving the Meta login. The pending choice is
 * read, not used up: only the person who started it, in this workspace, before it expires. Page access tokens never go
 * to the browser.
 */
export const POST = withOrg({ feature: "publishing", level: "full", input }, async (ctx, i) => {
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    throw new AppError("FORBIDDEN", "Only owners and admins can connect channels.", 403);
  }

  const { data, error } = await createAdminClient().rpc("meta_pending_get", { p_id: i.pendingId, p_org: ctx.orgId, p_user: ctx.user.id });
  if (error) {
    ctx.log.error("could not read pending meta selection", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not load your choices. Please try again.", 500);
  }
  const row = data?.[0];
  // Unknown, someone else's, or expired: all look the same to the caller.
  if (!row) return { reason: "pending_expired", pages: [], accounts: [] };

  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) throw new AppError("INTERNAL_ERROR", "Meta app credentials are not configured.", 500);
  const graphVersion = process.env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;

  if (row.platform === "instagram") {
    const res = await listMetaInstagramAccounts({ fetch: (u, init) => fetch(u, init), graphVersion, appSecret, systemUserToken: row.user_token });
    return { platform: "instagram", accounts: res.accounts, ...(res.reason ? { reason: res.reason } : {}) };
  }
  const res = await listMetaPages({ fetch: (u, init) => fetch(u, init), graphVersion, appSecret, userToken: row.user_token });
  return {
    platform: "facebook",
    pages: res.pages.map((p) => ({ id: p.id, name: p.name, category: p.category })),
    ...(res.reason ? { reason: res.reason } : {}),
  };
});
