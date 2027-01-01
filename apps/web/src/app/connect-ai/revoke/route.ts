import { hashKey } from "@/lib/server-only/ai-apps";
import { formOf, oauthJson, tooMany } from "@/lib/server-only/oauth-http";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

/** An AI app gives its keys back (RFC 7009). Having the key is the right to end it; the answer never says whether it existed. */
export async function POST(req: Request): Promise<Response> {
  const wait = tooMany(req, "revoke", 30);
  if (wait) return wait;
  const key = (await formOf(req)).get("token") ?? "";
  const { error } = await createAdminClient().rpc("ai_app_give_back", { p_key: hashKey(key) });
  if (error) return oauthJson({ error: "server_error" }, 500);
  return oauthJson({});
}
