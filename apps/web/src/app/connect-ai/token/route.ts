import { AI_APP_KEY_SECONDS, AI_APP_SCOPE, createLogger } from "@growth-os/shared";
import { challengeOf, hashKey, mcpUrl, newKey, signInFor } from "@/lib/server-only/ai-apps";
import { formOf, oauthError, oauthJson, tooMany } from "@/lib/server-only/oauth-http";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

/** An AI app swaps its code for keys, or renews them. */
export async function POST(req: Request): Promise<Response> {
  const wait = tooMany(req, "token", 120);
  if (wait) return wait;
  const f = await formOf(req);
  const client = f.get("client_id") ?? "";
  const resource = f.get("resource");
  if (!client) return oauthError("invalid_request", "client_id is missing.");
  if (resource && resource.replace(/\/$/, "") !== mcpUrl()) return oauthError("invalid_target", "These keys are only for the Growth OS connection.");
  const admin = createAdminClient();
  const log = createLogger({});
  const [access, refresh] = [newKey("access"), newKey("refresh")];
  const keys = { p_access: hashKey(access), p_refresh: hashKey(refresh) };

  const grant = f.get("grant_type");
  let given: { data: boolean | null; error: { message: string } | null };
  if (grant === "authorization_code") {
    const verifier = f.get("code_verifier") ?? "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError("invalid_grant", "code_verifier is missing or not valid.");
    given = await admin.rpc("ai_app_exchange", { p_code: hashKey(f.get("code") ?? ""), p_client: client, p_redirect: f.get("redirect_uri") ?? "", p_challenge: challengeOf(verifier), ...keys });
  } else if (grant === "refresh_token") {
    given = await admin.rpc("ai_app_renew", { p_old: hashKey(f.get("refresh_token") ?? ""), p_client: client, ...keys });
  } else {
    return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
  if (given.error) {
    log.error("an AI app's keys could not be made", { error: given.error.message });
    return oauthError("server_error", "Please try again.", 500);
  }
  if (!given.data) return oauthError("invalid_grant", "That code or key is not valid any more. Connect again.");

  if (grant === "authorization_code") {
    // Made now rather than at the first call, so that one is quick. If it fails, the first call makes it.
    try {
      const open = await admin.rpc("ai_app_open", { p_access: keys.p_access });
      const c = open.data?.[0];
      if (c) await signInFor(c.connection_id, c.user_id);
    } catch (e) {
      log.warn("the AI app's sign-in will be made at its first call", { error: e instanceof Error ? e.message : String(e) });
    }
  }
  return oauthJson({ access_token: access, token_type: "Bearer", expires_in: AI_APP_KEY_SECONDS, refresh_token: refresh, scope: AI_APP_SCOPE });
}
