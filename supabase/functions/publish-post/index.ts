import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireBrandAccess } from "../_shared/auth.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const LINKEDIN_API_VERSION = Deno.env.get("LINKEDIN_API_VERSION") || "202611";

    // 1. Check who is calling
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Not logged in" }, 401);

    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Not logged in" }, 401);

    // 2. Read input
    const { connectionId, text } = await req.json();
    if (!connectionId || !text?.trim()) {
      return json({ error: "connectionId and text are required" }, 400);
    }

    const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // 3. Look up the LinkedIn connection and verify brand publishing access
    const { data: conn, error: connErr } = await admin
      .from("social_connections")
      .select("id, brand_id, platform, account_id, status, token_secret_id, expires_at")
      .eq("id", connectionId)
      .maybeSingle();

    if (connErr || !conn) return json({ error: "Connection not found" }, 404);
    const access = await requireBrandAccess(admin, userClient, user.id, conn.brand_id, "publish");
    if (!access.ok) return json({ error: access.error }, access.status);
    if (conn.platform !== "linkedin") return json({ error: "Unsupported platform" }, 400);
    if (conn.status !== "connected") return json({ error: "Reconnect needed" }, 400);
    if (!conn.token_secret_id) return json({ error: "Token missing" }, 400);
    if (conn.expires_at && new Date(conn.expires_at) <= new Date()) {
      return json({ error: "Reconnect needed" }, 401);
    }

    // 4. Read the token from Vault via SECURITY DEFINER RPC (never exposed to browser or logged)
    const { data: decryptedSecret, error: secErr } = await admin.rpc(
      "get_social_secret",
      { p_secret_id: conn.token_secret_id }
    );

    const accessToken = typeof decryptedSecret === "string" ? decryptedSecret : null;
    if (secErr || !accessToken) return json({ error: "Token missing" }, 500);

    // 5. Publish text post to LinkedIn Posts API
    const authorUrn = `urn:li:person:${conn.account_id}`;
    const liRes = await fetch("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "Linkedin-Version": LINKEDIN_API_VERSION,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify({
        author: authorUrn,
        commentary: text.trim(),
        visibility: "PUBLIC",
        distribution: {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        lifecycleState: "PUBLISHED",
      }),
    });

    if (!liRes.ok) {
      const errBody = await liRes.text();
      console.error("LinkedIn publish failed:", liRes.status, errBody);
      if (liRes.status === 401) {
        return json({ error: "Reconnect needed" }, 401);
      }
      return json({ error: "LinkedIn rejected the post", status: liRes.status }, 502);
    }

    const postUrn = liRes.headers.get("x-restli-id");
    return json({ ok: true, postUrn });
  } catch (e) {
    console.error("publish-post error:", (e as Error).message);
    return json({ error: "Could not publish post" }, 500);
  }
});