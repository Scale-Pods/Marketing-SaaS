import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireBrandAccess } from "../_shared/auth.ts";
import {
  fetchAllMetaPages,
  fetchAssignedInstagramAccounts,
  filterCreatablePages,
} from "../_shared/providers/facebook.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Not logged in" }, 401);

    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Not logged in" }, 401);

    // Take ONLY pendingId and selected target id; brand_id and platform come strictly from the DB pending row
    const { pendingId, pageId, accountId } = await req.json();
    const targetId = typeof accountId === "string" && accountId ? accountId : pageId;
    if (!pendingId || typeof pendingId !== "string" || !targetId || typeof targetId !== "string") {
      return json({ error: "pendingId and target account/page id are required" }, 400);
    }

    const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { data: pending, error: pendErr } = await admin
      .from("oauth_pending_pages")
      .select("id, user_id, brand_id, platform, user_token_secret_id, expires_at")
      .eq("id", pendingId)
      .maybeSingle();

    if (pendErr || !pending || pending.user_id !== user.id) {
      return json({ error: "That selection session is no longer valid.", reason: "pending_invalid" }, 404);
    }
    if (pending.platform !== "facebook" && pending.platform !== "instagram") {
      return json({ error: "That selection session does not match a Meta flow.", reason: "pending_invalid" }, 400);
    }
    if (new Date(pending.expires_at) <= new Date()) {
      return json({ error: "That selection session expired. Please connect again.", reason: "pending_expired" }, 410);
    }

    const access = await requireBrandAccess(admin, userClient, user.id, pending.brand_id, "manage");
    if (!access.ok) return json({ error: access.error }, access.status);

    // Atomically claim the pending row so it cannot be finalized twice
    const { data: claimed } = await admin
      .from("oauth_pending_pages")
      .delete()
      .eq("id", pending.id)
      .eq("user_id", user.id)
      .eq("platform", pending.platform)
      .select("id, user_token_secret_id")
      .maybeSingle();

    if (!claimed) {
      return json({ error: "That selection session was already used.", reason: "pending_invalid" }, 409);
    }

    let userToken: string | null = null;
    try {
      const { data: secret, error: secErr } = await admin.rpc("get_social_secret", {
        p_secret_id: claimed.user_token_secret_id,
      });
      if (!secErr && typeof secret === "string" && secret.length > 0) {
        userToken = secret;
      }

      if (!userToken) {
        return json({ error: "Connection session expired. Please connect again.", reason: "pending_expired" }, 410);
      }

      if (pending.platform === "instagram") {
        // Re-verify the chosen Instagram account is in the user's own assigned list
        const accounts = await fetchAssignedInstagramAccounts(userToken);
        const chosen = accounts.find((a) => a.id === targetId);
        if (!chosen) {
          return json({
            error: "That Instagram account is not assigned to this login session.",
            reason: "no_accounts",
          }, 400);
        }

        // Each social_connections row holds its own Vault copy so disconnect never breaks siblings
        const { data: igTokenId, error: storeErr } = await admin.rpc("store_social_secret", {
          p_secret: userToken,
          p_name: `social_access:${crypto.randomUUID()}`,
        });
        if (storeErr || !igTokenId) throw storeErr ?? new Error("Failed to store Instagram token");

        const displayName = chosen.username ? `@${chosen.username}` : chosen.id;
        const { error: upsertErr } = await admin.from("social_connections").upsert({
          brand_id: pending.brand_id,
          platform: "instagram",
          account_id: chosen.id,
          account_name: displayName,
          status: "connected",
          token_secret_id: igTokenId,
          refresh_secret_id: null,
          expires_at: null,
          scopes: null,
          health_fail_count: 0,
          connected_by: user.id,
          updated_at: new Date().toISOString(),
        }, { onConflict: "brand_id,platform,account_id" });
        if (upsertErr) throw upsertErr;

        return json({
          ok: true,
          platform: "instagram",
          accountId: chosen.id,
          accountName: displayName,
        });
      }

      // Facebook: re-fetch user's own /me/accounts list and verify CREATE_CONTENT task
      const allPages = await fetchAllMetaPages(userToken);
      const creatable = filterCreatablePages(allPages);
      const chosen = creatable.find((p) => p.id === targetId);

      if (!chosen || !chosen.access_token) {
        return json({
          error: "That Facebook Page is not available or lacks content-creation permission.",
          reason: "no_content_task",
        }, 400);
      }

      const { data: pageTokenId, error: storeErr } = await admin.rpc("store_social_secret", {
        p_secret: chosen.access_token,
        p_name: `social_access:${crypto.randomUUID()}`,
      });
      if (storeErr || !pageTokenId) throw storeErr ?? new Error("Failed to store Page token");

      // Long-lived Page access tokens from a long-lived user token do not expire on a timer
      const { error: upsertErr } = await admin.from("social_connections").upsert({
        brand_id: pending.brand_id,
        platform: "facebook",
        account_id: chosen.id,
        account_name: chosen.name,
        status: "connected",
        token_secret_id: pageTokenId,
        refresh_secret_id: null,
        expires_at: null,
        scopes: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"],
        health_fail_count: 0,
        connected_by: user.id,
        updated_at: new Date().toISOString(),
      }, { onConflict: "brand_id,platform,account_id" });
      if (upsertErr) throw upsertErr;

      return json({
        ok: true,
        platform: "facebook",
        accountId: chosen.id,
        accountName: chosen.name,
      });
    } finally {
      await admin.rpc("delete_social_secret", {
        p_secret_id: claimed.user_token_secret_id,
      });
    }
  } catch (e) {
    console.error("meta-finalize error:", (e as Error).message);
    return json({ error: "Could not finish connecting Facebook Page" }, 500);
  }
});
