import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { getProvider } from "../_shared/providers/index.ts";
import { requireBrandAccess } from "../_shared/auth.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function randomState() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

    // 1. Who is calling? Use the logged-in user's token.
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Not logged in" }, 401);
    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Not logged in" }, 401);

    // 2. What do they want?
    const { platform, brandId } = await req.json();
    if (!platform || !brandId) return json({ error: "platform and brandId required" }, 400);
    const provider = getProvider(platform);

    // 3. Verify the caller is allowed to manage this brand
    const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const access = await requireBrandAccess(admin, userClient, user.id, brandId, "manage");
    if (!access.ok) return json({ error: access.error }, access.status);

    // 4. Save a one-time ticket (state), valid 10 minutes
    const state = randomState();
    const { error: insErr } = await admin.from("oauth_states").insert({
      state,
      user_id: user.id,
      brand_id: brandId,
      platform,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    if (insErr) throw insErr;

    // 4. Build the platform's login URL
    const redirectUri = `${SUPABASE_URL}/functions/v1/oauth-callback`;
    return json({ url: provider.getConnectUrl({ state, redirectUri }) });
  } catch (e) {
    console.error("connect-start error:", (e as Error).message); // never log tokens
    return json({ error: "Could not start connection" }, 500);
  }
});