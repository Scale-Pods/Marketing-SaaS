import { socialError, type SocialError } from "../errors";
import type { FetchLike } from "./types";

/** Never put a response body in an error message: it can echo tokens. Only short, fixed text leaves this file. */
export function errorForStatus(status: number, what: string): SocialError {
  if (status === 401) return socialError("AUTH_EXPIRED");
  if (status === 429) return socialError("RATE_LIMITED");
  if (status >= 500) return socialError("PROVIDER_DOWN");
  if (status === 403) return socialError("PLATFORM_REJECTED", `${what}: the platform refused permission. Reconnect the channel and accept every permission it asks for.`);
  if (status === 413) return socialError("MEDIA_TOO_LARGE");
  if (status === 400 || status === 404 || status === 409 || status === 422) return socialError("PLATFORM_REJECTED", `${what}: the platform rejected the request.`);
  return socialError("UNKNOWN");
}

/** A network failure is the platform being unreachable: worth retrying. */
export async function send(fetchFn: FetchLike, url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch {
    throw socialError("PROVIDER_DOWN");
  }
}

/**
 * The one call that puts a post online. When its outcome is unknown (the connection dropped, a server error) the post
 * may already be live, so it is never retried: UNKNOWN asks the customer to look.
 */
export async function goLive(fetchFn: FetchLike, url: string, init: RequestInit, what: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch {
    throw socialError("UNKNOWN");
  }
  if (res.status >= 500) throw socialError("UNKNOWN");
  if (!res.ok) throw errorForStatus(res.status, what);
  return res;
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function sendJson<T>(fetchFn: FetchLike, url: string, init: RequestInit, what: string): Promise<T> {
  const res = await send(fetchFn, url, init);
  if (!res.ok) throw errorForStatus(res.status, what);
  try {
    return (await res.json()) as T;
  } catch {
    throw socialError("PROVIDER_DOWN");
  }
}

export function form(values: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values).toString(),
  };
}

export function scopesOf(raw: unknown): string[] {
  return typeof raw === "string" ? raw.split(/[\s,]+/).filter(Boolean) : [];
}

export function expiryFrom(seconds: unknown, now: () => Date): Date | null {
  return typeof seconds === "number" && seconds > 0 ? new Date(now().getTime() + seconds * 1000) : null;
}
