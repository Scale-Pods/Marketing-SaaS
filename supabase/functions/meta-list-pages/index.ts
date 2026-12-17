import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { requireBrandAccess } from "../_shared/auth.ts";
import {
  fetchAllMetaPages,
  fetchAssignedInstagramAccounts,
  filterCreatablePages,
  type MetaInstagramAccountSummary,
  type MetaPageSummary,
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

    const { pendingId } = await req.json();
    if (!pendingId || typeof pendingId !== "string") {
      return json({ error: "pendingId is required", reason: "pending_invalid" }, 400);
    }

    const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { data: pending, error: pendErr } = await admin
      .from("oauth_pending_pages")
      .select("id, user_id, brand_id, platform, user_token_secret_id, expires_at")
      .eq("id", pendingId)
      .maybeSingle();

    if (pendErr || !pending || pending.user_id !== user.id) {
      return json({ error: "Connection session not found", reason: "pending_invalid" }, 404);
    }
    if (pending.platform !== "facebook" && pending.platform !== "instagram") {
      return json({ error: "Unsupported platform for selection", reason: "pending_invalid" }, 400);
    }
    if (new Date(pending.expires_at) <= new Date()) {
      return json({ error: "Connection session expired", reason: "pending_expired" }, 410);
    }

    const access = await requireBrandAccess(admin, userClient, user.id, pending.brand_id, "manage");
    if (!access.ok) return json({ error: access.error }, access.status);

    const { data: userToken, error: secErr } = await admin.rpc("get_social_secret", {
      p_secret_id: pending.user_token_secret_id,
    });
    if (secErr || typeof userToken !== "string" || !userToken) {
      return json({ error: "Connection session expired", reason: "pending_expired" }, 410);
    }

    if (pending.platform === "instagram") {
      const accounts: MetaInstagramAccountSummary[] = await fetchAssignedInstagramAccounts(userToken);
      if (accounts.length === 0) {
        return json({ platform: "instagram", accounts: [] as MetaInstagramAccountSummary[], reason: "no_accounts" });
      }
      // Never return access tokens or secrets to the browser
      return json({
        platform: "instagram",
        accounts: accounts.map((a) => ({ id: a.id, username: a.username })),
      });
    }

    const allPages = await fetchAllMetaPages(userToken);
    if (allPages.length === 0) {
      return json({ platform: "facebook", pages: [] as MetaPageSummary[], reason: "no_pages" });
    }

    const creatable = filterCreatablePages(allPages);
    if (creatable.length === 0) {
      return json({ platform: "facebook", pages: [] as MetaPageSummary[], reason: "no_content_task" });
    }

    // Never return access_token or any secret to the browser
    const pages: MetaPageSummary[] = creatable.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category ?? null,
    }));

    return json({ platform: "facebook", pages });
  } catch (e) {
    console.error("meta-list-pages error:", (e as Error).message);
    return json({ error: "Could not load Facebook Pages" }, 500);
  }
});
