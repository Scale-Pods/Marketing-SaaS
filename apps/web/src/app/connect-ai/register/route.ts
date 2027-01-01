import { registerClient } from "@/lib/server-only/ai-apps";
import { oauthError, oauthJson, tooMany } from "@/lib/server-only/oauth-http";

/** An AI app introduces itself (RFC 7591). This gives it a name to ask with, and nothing else. */
export async function POST(req: Request): Promise<Response> {
  const wait = tooMany(req, "register", 20);
  if (wait) return wait;
  const text = await req.text();
  let raw: unknown = null;
  try {
    raw = text.length > 20_000 ? null : JSON.parse(text);
  } catch {
    raw = null;
  }
  const client = registerClient(raw);
  if (!client) return oauthError("invalid_redirect_uri", "redirect_uris must be https addresses, or http addresses on the person's own computer.");
  return oauthJson({ client_id: client.id, client_name: client.name, redirect_uris: client.redirects, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
}
