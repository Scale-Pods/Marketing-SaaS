/** Sign-in rules shared by the server code. Pure functions, so they can be tested on their own. */

/** Owners and admins must use two-factor authentication (P01). */
export const MFA_REQUIRED_ROLES = ["owner", "admin"] as const;

/**
 * Must this role pass two-factor authentication?
 *
 * `enforcement` is the `MFA_ENFORCEMENT` setting. Only the exact word "off" switches the requirement off, so a
 * missing or mistyped value keeps it on. It is off on the live site while the product is being built and MUST be
 * removed before launch.
 */
export function mfaRequiredFor(role: string, enforcement: string | undefined): boolean {
  if (enforcement === "off") return false;
  return (MFA_REQUIRED_ROLES as readonly string[]).includes(role);
}

export const MIN_PASSWORD_LENGTH = 10;
/** Supabase Auth (bcrypt) ignores anything after 72 bytes, so longer is refused instead of silently cut. */
export const MAX_PASSWORD_LENGTH = 72;

/** Why a new password cannot be used, or null if it can. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Password must be at most ${MAX_PASSWORD_LENGTH} characters long.`;
  if (password !== confirm) return "The two passwords do not match.";
  return null;
}

const EMAIL_LINK_METHODS = new Set(["recovery", "otp", "magiclink"]);
const EMAIL_LINK_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Was this session opened from an emailed link recently? `methods` is Supabase's `currentAuthenticationMethods`.
 * Anything unclear (a plain name without a time, an old entry, a password sign-in) is a no.
 */
export function isEmailLinkSession(methods: readonly unknown[] | undefined | null, now: number = Date.now()): boolean {
  return (methods ?? []).some((m) => {
    if (!m || typeof m !== "object") return false;
    const { method, timestamp } = m as { method?: unknown; timestamp?: unknown };
    return typeof method === "string" && EMAIL_LINK_METHODS.has(method) && typeof timestamp === "number" && now - timestamp * 1000 <= EMAIL_LINK_MAX_AGE_MS;
  });
}

/** The code from a sign-in email, or null. Supabase sends 6 digits here; up to 8 is accepted if that is ever changed. */
export function loginCodeFrom(raw: string | null | undefined): string | null {
  const code = (raw ?? "").replace(/\s+/g, "");
  return /^\d{6,8}$/.test(code) ? code : null;
}

/**
 * What to tell someone who asked for a sign-in code. An address with no account is refused by Supabase
 * ("otp_disabled") and gets the same answer as a real one, so the form cannot be used to find out who has an account.
 * Only an accepted or refused-for-that-reason request counts as "sent".
 */
export function loginCodeSendResult(error: { code?: string; status?: number } | null | undefined): "sent" | "wait" | "captcha" | "failed" {
  if (!error || error.code === "otp_disabled") return "sent";
  if (error.status === 429) return "wait";
  if (error.code === "captcha_failed") return "captcha";
  return "failed";
}
