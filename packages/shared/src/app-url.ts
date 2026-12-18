import { AppError } from "./errors";

const SETTING = "NEXT_PUBLIC_APP_URL";

function origin(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * The address people use to open this app, taken from NEXT_PUBLIC_APP_URL, as an origin (no trailing slash, no path).
 * Anything that sends a customer to another site and back (a platform login) must use this, never the address a request
 * seems to have come from: behind a tunnel or a proxy that one is not the public address.
 * Throws a plain-words error that names the setting. With `requireHttps` it also refuses plain http, for platforms such as Meta.
 */
export function appBaseUrl(raw: string | undefined, opts: { requireHttps?: boolean; platformName?: string } = {}): string {
  const value = raw?.trim();
  if (!value) {
    throw new AppError("INTERNAL_ERROR", `The app address (${SETTING}) is not set on this server. Set it to the address people use to open the app, for example https://marketing.example.com.`, 500);
  }
  const base = origin(value);
  if (!base) {
    throw new AppError("INTERNAL_ERROR", `The app address (${SETTING}) is not a valid web address. It must start with https:// (or http:// for local work).`, 500);
  }
  if (opts.requireHttps && !base.startsWith("https://")) {
    throw new AppError(
      "VALIDATION_ERROR",
      `${opts.platformName ?? "This platform"} only accepts https addresses, but the app address (${SETTING}) is ${base}. Use an https address: the live domain, or a tunnel that points to this app.`,
      400,
    );
  }
  return base;
}

/** Where to send someone after a login step: the configured app address, or (if it is missing or broken) the address the request came to. */
export function redirectBase(raw: string | undefined, requestOrigin: string): string {
  return (raw?.trim() && origin(raw.trim())) || requestOrigin;
}
