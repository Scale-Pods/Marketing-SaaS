import { createClient } from "npm:@supabase/supabase-js@2";
import { getProvider } from "../_shared/providers/index.ts";
import { ProviderOAuthError } from "../_shared/providers/types.ts";

const APP_URL = Deno.env.get("APP_URL")!; // e.g. http://localhost:5173

const back = (params: Record<string, string>) =>
  new Response(null, {
    status: 302,
    headers: { Location: `${APP_URL}/settings/channels?${new URLSearchParams(params)}` },
  });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const platformError = url.searchParams.get("error"); // user pressed Cancel

  if (platformError) return back({ connect: "error", reason: platformError });
  if (!code || !state) return back({ connect: "error", reason: "missing_params" });

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    // 1. Check the ticket, and use it up (one time only)
    const { data: row } = await admin
      .from("oauth_states").delete().eq("state", state).select().maybeSingle();
    if (!row) return back({ connect: "error", reason: "invalid_state" });
    if (new Date(row.expires_at) < new Date()) return back({ connect: "error", reason: "expired" });

    // 2. Swap the code for a token
    const provider = getProvider(row.platform);
    const redirectUri = `${SUPABASE_URL}/functions/v1/oauth-callback`;
    const tokens = await provider.exchangeCode({ code, redirectUri });

    // 2b. Meta (Facebook / Instagram) uses two-phase selection: store token in Vault, create pending ticket
    if (row.platform === "facebook" || row.platform === "instagram") {
      const { data: userTokenId, error: secErr } = await admin.rpc("store_social_secret", {
        p_secret: tokens.accessToken,
        p_name: `meta_pending_user:${crypto.randomUUID()}`,
      });
      if (secErr || !userTokenId) throw secErr ?? new Error("Failed to store pending token");

      const { data: pending, error: pendErr } = await admin
        .from("oauth_pending_pages")
        .insert({
          user_id: row.user_id,
          brand_id: row.brand_id,
          platform: row.platform,
          user_token_secret_id: userTokenId,
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        })
        .select("id")
        .single();
      if (pendErr || !pending) throw pendErr ?? new Error("Failed to create pending ticket");

      return back({
        connect: row.platform === "instagram" ? "select_account" : "select_page",
        platform: row.platform,
        pending: pending.id,
      });
    }

    const account = await provider.getAccountInfo(tokens.accessToken);

    // 3. Store tokens encrypted in Vault
    const { data: tokenId, error: e1 } = await admin.rpc("store_social_secret", {
      p_secret: tokens.accessToken,
      p_name: `social_access:${crypto.randomUUID()}`,
    });
    if (e1) throw e1;

    let refreshId: string | null = null;
    if (tokens.refreshToken) {
      const { data, error: e2 } = await admin.rpc("store_social_secret", {
        p_secret: tokens.refreshToken,
        p_name: `social_refresh:${crypto.randomUUID()}`,
      });
      if (e2) throw e2;
      refreshId = data;
    }

    // 4. Save the connection (reconnecting updates the same row)
    const { error: e3 } = await admin.from("social_connections").upsert({
      brand_id: row.brand_id,
      platform: row.platform,
      account_id: account.accountId,
      account_name: account.accountName,
      status: "connected",
      token_secret_id: tokenId,
      refresh_secret_id: refreshId,
      expires_at: tokens.expiresIn
        ? new Date(Date.now() + tokens.expiresIn * 1000).toISOString() : null,
      scopes: tokens.scope ? tokens.scope.split(/[ ,]+/) : null,
      health_fail_count: 0,
      connected_by: row.user_id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "brand_id,platform,account_id" });
    if (e3) throw e3;

    return back({ connect: "success", platform: row.platform });
  } catch (e) {
    console.error("oauth-callback error:", (e as Error).message); // never log tokens
    if (e instanceof ProviderOAuthError) {
      return back({ connect: "error", reason: e.reason });
    }
    return back({ connect: "error", reason: "server_error" });
  }
});