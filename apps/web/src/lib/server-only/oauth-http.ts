import "server-only";
import { RateLimiter } from "@growth-os/shared";

const limiter = new RateLimiter();
const HEADERS = { "Cache-Control": "no-store", Pragma: "no-cache" };

export const oauthJson = (body: unknown, status = 200): Response => Response.json(body, { status, headers: HEADERS });
/** An error in the form every app understands (RFC 6749). */
export const oauthError = (error: string, description: string, status = 400): Response => oauthJson({ error, error_description: description }, status);

/** These addresses are open to everyone, so each caller gets only so many tries a minute. */
export function tooMany(req: Request, what: string, perMinute: number): Response | null {
  const ip = (req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown").trim();
  return limiter.check(`${what}:${ip}`, perMinute, 60_000) ? oauthError("temporarily_unavailable", "Too many requests. Try again in a minute.", 429) : null;
}

export async function formOf(req: Request): Promise<URLSearchParams> {
  const text = await req.text();
  return new URLSearchParams(text.length > 20_000 ? "" : text);
}
