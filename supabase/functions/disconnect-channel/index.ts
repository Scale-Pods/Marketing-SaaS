import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireBrandAccess } from "../_shared/auth.ts";
import { getProvider } from "../_shared/providers/index.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

    // 1. Verify caller JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Not logged in" }, 401);

    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Not logged in" }, 401);

    // 2. Read connectionId
    const { connectionId } = await req.json();
    if (!connectionId) return json({ error: "connectionId is required" }, 400);

    const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // 3. Look up connection & verify caller may manage its brand
    const { data: conn, error: connErr } = await admin
      .from("social_connections")
      .select("id, brand_id, platform, status, token_secret_id, refresh_secret_id")
      .eq("id", connectionId)
      .maybeSingle();

    if (connErr || !conn) return json({ error: "Connection not found" }, 404);

    const access = await requireBrandAccess(admin, userClient, user.id, conn.brand_id, "manage");
    if (!access.ok) return json({ error: access.error }, access.status);

    // 4. Revoke at provider if supported (e.g. Google/YouTube), then delete Vault secrets
    const revokeSecretId = conn.refresh_secret_id ?? conn.token_secret_id;
    if (revokeSecretId) {
      try {
        const provider = getProvider(conn.platform);
        if (provider.revokeToken) {
          const { data: secret } = await admin.rpc("get_social_secret", {
            p_secret_id: revokeSecretId,
          });
          if (typeof secret === "string" && secret.length > 0) {
            await provider.revokeToken(secret);
          }
        }
      } catch (revokeErr) {
        console.warn(
          "disconnect-channel revoke warning:",
          (revokeErr as Error).message,
        );
      }
    }

    const secretIds = [conn.token_secret_id, conn.refresh_secret_id].filter(
      (id): id is string => typeof id === "string" && id.length > 0,
    );
    for (const secretId of secretIds) {
      const { error: delErr } = await admin.rpc("delete_social_secret", {
        p_secret_id: secretId,
      });
      if (delErr) throw delErr;
    }

    // 5. Mark connection disconnected and clear secret references
    const { error: updErr } = await admin
      .from("social_connections")
      .update({
        status: "disconnected",
        token_secret_id: null,
        refresh_secret_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", conn.id);
    if (updErr) throw updErr;

    return json({ ok: true, connectionId: conn.id });
  } catch (e) {
    console.error("disconnect-channel error:", (e as Error).message); // never log tokens
    return json({ error: "Could not disconnect channel" }, 500);
  }
});
