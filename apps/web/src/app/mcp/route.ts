import { createMcpHandler } from "@modelcontextprotocol/server";
import { AI_APP_SCOPE, RateLimiter, createLogger } from "@growth-os/shared";
import { appUrl, clientAs, hashKey } from "@/lib/server-only/ai-apps";
import { brandFor, mcpServerFor, type McpCaller } from "@/lib/server-only/mcp-tools";
import { inSeat } from "@/lib/server-only/seat";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const limiter = new RateLimiter();
const rpcError = (status: number, code: number, message: string, headers: Record<string, string> = {}, id: unknown = null) => Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers });
const signIn = (error?: string) =>
  rpcError(401, -32001, "Sign in to Growth OS to use this.", {
    "WWW-Authenticate": `Bearer resource_metadata="${appUrl()}/.well-known/oauth-protected-resource/mcp", scope="${AI_APP_SCOPE}"${error ? `, error="${error}"` : ""}`,
  });

/**
 * Growth OS for other AI apps: the Model Context Protocol over HTTP, without sessions. Every call brings its key. The key says whose
 * it is, and everything after that runs as that person, in the one workspace they connected.
 */
async function serve(req: Request): Promise<Response> {
  const origin = req.headers.get("origin");
  if (origin && origin !== appUrl()) return rpcError(403, -32000, "Not from a web page of another site.");
  const key = /^Bearer (gos_access_[A-Za-z0-9_-]{43})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key) return signIn(req.headers.has("authorization") ? "invalid_token" : undefined);

  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  const open = await createAdminClient().rpc("ai_app_open", { p_access: hashKey(key) });
  if (open.error) {
    createLogger({ request_id: requestId }).error("an AI app's key could not be checked", { error: open.error.message });
    return rpcError(500, -32603, "Please try again.");
  }
  const c = open.data?.[0];
  if (!c) return signIn("invalid_token");
  const log = createLogger({ request_id: requestId, org_id: c.org_id, user_id: c.user_id, connection_id: c.connection_id });
  const wait = limiter.check(c.connection_id, 120, 60_000);
  if (wait) return rpcError(429, -32000, `Too many calls. Try again in ${wait}s.`, { "Retry-After": String(wait) });
  if (req.method !== "POST") return rpcError(405, -32000, "Method not allowed.", { Allow: "POST" });

  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 200_000) return rpcError(413, -32600, "That is too large.");
    body = JSON.parse(text);
  } catch {
    return rpcError(400, -32700, "That is not valid JSON.");
  }
  const asked = body as { id?: unknown; method?: unknown; params?: { arguments?: Record<string, unknown> } };
  // Nothing here sends news by itself, and a stream that stays open would only hold a server.
  if (asked.method === "subscriptions/listen") return rpcError(404, -32601, "Method not found", {}, asked.id ?? null);

  try {
    const supabase = await clientAs(c);
    const [org, brands, levels] = await Promise.all([
      supabase.from("organizations").select("name").eq("id", c.org_id).maybeSingle(),
      supabase.from("brands").select("id, name").eq("org_id", c.org_id).order("created_at").limit(100),
      supabase.rpc("my_feature_levels", { p_org: c.org_id }),
    ]);
    const failed = org.error ?? brands.error ?? levels.error;
    if (failed) throw new Error(failed.message);
    if (!org.data) return signIn("invalid_token");
    const caller: McpCaller = {
      supabase, log, connectionId: c.connection_id, orgId: c.org_id, userId: c.user_id, rights: c.rights, timeZone: c.time_zone,
      levels: new Map((levels.data ?? []).map((f) => [f.feature, f.level])), workspace: org.data.name, brands: brands.data ?? [],
    };
    let brandId: string | null = caller.brands[0]?.id ?? null;
    try {
      brandId = brandFor(caller, asked.params?.arguments ?? {});
    } catch {
      // the tool itself says which brands there are
    }
    return await inSeat({ supabase, orgId: c.org_id, brandId, twoFactor: c.two_factor }, async () => {
      const handler = createMcpHandler(() => mcpServerFor(caller), { responseMode: "json", onerror: (e) => log.warn("an AI app's request was refused", { error: e.message }) });
      const res = await handler.fetch(req, { parsedBody: body });
      // Read to the end here, so that the work is over while this call is still this person's.
      const out = await res.arrayBuffer();
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "no-store");
      headers.set("x-request-id", requestId);
      return new Response(out.byteLength ? out : null, { status: res.status, headers });
    });
  } catch (e) {
    log.error("an AI app's request failed", { error: e instanceof Error ? e.message : String(e) });
    return rpcError(500, -32603, "Something went wrong in Growth OS. Please try again.", {}, asked.id ?? null);
  }
}

export { serve as GET, serve as POST, serve as DELETE };
