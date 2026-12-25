import "server-only";
import { RateLimiter, createLogger } from "@growth-os/shared";
import { liveKeyHash } from "@growth-os/shared/src/blog-live";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

/**
 * What a customer's own website asks for. There is no signed-in person here: the key decides which website it is, and the
 * database gives out only what is shown on that website (blog_live_read).
 */
const limiter = new RateLimiter();

export const callerIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

/** Seconds to wait, or 0. */
export const tooMany = (key: string, perMinute: number) => limiter.check(key, perMinute, 60_000);

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store", ...headers } });
const failed = (status: number, code: string, message: string, headers?: Record<string, string>) => reply(status, { error: { code, message } }, headers);

export async function liveRead(req: Request, slug: string | null): Promise<Response> {
  const hash = liveKeyHash(/^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "");
  // A wrong key counts against the caller's address, a right one against the website.
  const wait = tooMany(`ip:${callerIp(req)}`, 600) || (hash ? tooMany(`key:${hash}`, 300) : 0);
  if (wait) return failed(429, "RATE_LIMITED", `Too many requests. Try again in ${wait}s.`, { "retry-after": String(wait) });
  if (!hash) return failed(401, "UNAUTHORIZED", "That key is not accepted.");
  if (slug !== null && !(slug.length <= 100 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))) return failed(404, "NOT_FOUND", "There is no such post.");

  const { data, error } = await createAdminClient().rpc("blog_live_read", { p_key_hash: hash, ...(slug === null ? {} : { p_slug: slug }) });
  if (error) {
    createLogger().error("blog posts could not be read for a website", { error: error.message });
    return failed(500, "INTERNAL_ERROR", "The posts could not be read. Please try again.");
  }
  if (data === null) return failed(401, "UNAUTHORIZED", "That key is not accepted.");
  if (slug !== null && !(data as { post: unknown }).post) return failed(404, "NOT_FOUND", "There is no such post.");
  return reply(200, data);
}
