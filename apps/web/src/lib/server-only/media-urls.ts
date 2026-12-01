import "server-only";
import { presignGet } from "@/lib/server-only/r2";

/** Links expire after 10 minutes (02-architecture: presigned URLs expire in 10 minutes). */
const EXPIRES_SECONDS = 600;

/**
 * Short-lived links for showing a workspace's own images (the bucket is private).
 * Only paths inside `org/{orgId}/` are signed; anything else is left out, so a page can never be used to read
 * another workspace's files. `orgId` must come from the session (getAppContext / OrgContext), never from a request.
 */
export async function signMediaPaths(orgId: string, paths: (string | null | undefined)[]): Promise<Record<string, string>> {
  const prefix = `org/${orgId}/`;
  const wanted = [...new Set(paths.filter((p): p is string => typeof p === "string" && p.startsWith(prefix) && !p.includes("..")))];
  const out: Record<string, string> = {};
  await Promise.all(
    wanted.map(async (p) => {
      out[p] = await presignGet(p, EXPIRES_SECONDS);
    }),
  );
  return out;
}
