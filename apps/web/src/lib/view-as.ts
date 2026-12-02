/** Cookie that holds the teammate an owner is previewing the app as. A preview only: it never changes real access. */
export const VIEW_AS_COOKIE = "gos_view_as";

export const VIEW_AS_MAX_AGE_SECONDS = 4 * 60 * 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUserId(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
