import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "./runner";

const DEFAULT_META_GRAPH_VERSION = "v27.0";

interface MetaConnectionRow {
  id: string;
  org_id: string;
  platform: string;
  account_id: string;
  token_secret_id: string | null;
  health_fail_count: number;
}

interface ExpiredPendingRow {
  id: string;
  user_token_secret_id: string;
}

type CheckOutcome = "valid" | "invalid" | "transient";

/**
 * Shared Meta Graph GET helper for worker health checks.
 * Never logs or throws URLs, query strings, tokens, or secrets.
 */
async function metaGraphGet(
  url: string,
  log: Logger,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> } | null> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    return null; // network failure / timeout -> transient
  }

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = (body.error ?? {}) as {
      code?: number;
      error_subcode?: number;
      type?: string;
    };
    log.warn("meta health check graph error", {
      status: res.status,
      code: err.code ?? null,
      subcode: err.error_subcode ?? null,
      type: err.type ?? null,
    });
  }

  return { ok: res.ok, status: res.status, body };
}

/**
 * Inspect token validity via /debug_token and (for Instagram) asset assignment via /{account_id}.
 * Marks "invalid" ONLY on documented invalid-token responses:
 * - /debug_token: data.is_valid === false (https://developers.facebook.com/docs/graph-api/reference/v27.0/debug_token)
 * - OAuth code 190: Invalid OAuth 2.0 Access Token (https://developers.facebook.com/docs/graph-api/guides/error-handling)
 * - OAuth code 100, error_subcode 33 on /{account_id}: object missing or asset unassigned (https://developers.facebook.com/docs/graph-api/guides/error-handling)
 * Never treats network failures, 5xx, timeouts, or rate limits as invalid.
 */
async function verifyMetaToken(
  graphVersion: string,
  conn: MetaConnectionRow,
  token: string,
  appId: string,
  appSecret: string,
  log: Logger,
): Promise<CheckOutcome> {
  const appAccessToken = `${appId}|${appSecret}`;
  const appProof = createHmac("sha256", appSecret)
    .update(appAccessToken)
    .digest("hex");

  const debugUrl = new URL(`https://graph.facebook.com/${graphVersion}/debug_token`);
  debugUrl.searchParams.set("input_token", token);
  debugUrl.searchParams.set("access_token", appAccessToken);
  debugUrl.searchParams.set("appsecret_proof", appProof);

  const debugRes = await metaGraphGet(debugUrl.toString(), log);
  if (!debugRes) return "transient";
  if (debugRes.status >= 500 || debugRes.status === 429) return "transient";

  if (!debugRes.ok) {
    const err = (debugRes.body.error ?? {}) as { code?: number };
    if (err.code === 190) return "invalid";
    return "transient";
  }

  const debugData = (debugRes.body.data ?? {}) as { is_valid?: boolean };
  if (debugData.is_valid === false) return "invalid";
  if (debugData.is_valid !== true) return "transient";

  if (conn.platform === "instagram") {
    const userProof = createHmac("sha256", appSecret).update(token).digest("hex");
    const acctUrl = new URL(`https://graph.facebook.com/${graphVersion}/${conn.account_id}`);
    acctUrl.searchParams.set("fields", "id");
    acctUrl.searchParams.set("access_token", token);
    acctUrl.searchParams.set("appsecret_proof", userProof);

    const acctRes = await metaGraphGet(acctUrl.toString(), log);
    if (!acctRes) return "transient";
    if (acctRes.status >= 500 || acctRes.status === 429) return "transient";

    if (!acctRes.ok) {
      const err = (acctRes.body.error ?? {}) as {
        code?: number;
        error_subcode?: number;
      };
      if (err.code === 190 || (err.code === 100 && err.error_subcode === 33)) {
        return "invalid";
      }
      return "transient";
    }
  }

  return "valid";
}

/**
 * Scheduled health check for Facebook Page and Instagram Unified Login connections.
 * Requires two consecutive documented invalid-token checks before marking status='expired'.
 */
export async function checkMetaPageTokens(
  db: SupabaseClient,
  env: NodeJS.ProcessEnv,
  log: Logger,
  limit = 100,
) {
  const appId = env.META_APP_ID?.trim();
  const appSecret = env.META_APP_SECRET?.trim();
  const graphVersion = env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;
  const summary = { checked: 0, flagged: 0, expired: 0, errors: 0 };

  if (!appId || !appSecret) {
    log.warn("skipping meta token health check: META_APP_ID or META_APP_SECRET is not set");
    return summary;
  }

  const { data: rows, error: listErr } = await db
    .from("social_connections")
    .select("id, org_id, platform, account_id, token_secret_id, health_fail_count")
    .in("platform", ["facebook", "instagram"])
    .eq("status", "connected")
    .limit(limit);

  if (listErr) {
    throw new Error(`list meta connections failed: ${listErr.message}`);
  }

  for (const conn of (rows ?? []) as MetaConnectionRow[]) {
    try {
      if (!conn.token_secret_id) {
        await db
          .from("social_connections")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", conn.id);
        summary.expired++;
        continue;
      }

      const { data: token, error: secErr } = await db.rpc("get_social_secret", {
        p_secret_id: conn.token_secret_id,
      });

      if (secErr || typeof token !== "string" || !token) {
        summary.errors++;
        continue;
      }

      const outcome = await verifyMetaToken(graphVersion, conn, token, appId, appSecret, log);
      summary.checked++;

      if (outcome === "valid") {
        if (conn.health_fail_count > 0) {
          await db
            .from("social_connections")
            .update({ health_fail_count: 0, updated_at: new Date().toISOString() })
            .eq("id", conn.id);
        }
        continue;
      }

      if (outcome === "invalid") {
        const nextFailCount = (conn.health_fail_count ?? 0) + 1;
        if (nextFailCount >= 2) {
          await db
            .from("social_connections")
            .update({
              status: "expired",
              health_fail_count: nextFailCount,
              updated_at: new Date().toISOString(),
            })
            .eq("id", conn.id);
          summary.expired++;
          log.warn("meta token invalid on 2 consecutive checks; marked expired", {
            connection_id: conn.id,
            org_id: conn.org_id,
            platform: conn.platform,
          });
        } else {
          await db
            .from("social_connections")
            .update({
              health_fail_count: nextFailCount,
              updated_at: new Date().toISOString(),
            })
            .eq("id", conn.id);
          summary.flagged++;
        }
      }
    } catch (e) {
      summary.errors++;
      log.error("meta token health check failed", {
        connection_id: conn.id,
        org_id: conn.org_id,
        platform: conn.platform,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return summary;
}

/**
 * Delete expired oauth_pending_pages rows and their Vault user_token secrets.
 */
export async function cleanupExpiredPendingPages(
  db: SupabaseClient,
  log: Logger,
  limit = 100,
) {
  const summary = { deleted: 0, errors: 0 };
  const nowIso = new Date().toISOString();

  const { data: rows, error: listErr } = await db
    .from("oauth_pending_pages")
    .select("id, user_token_secret_id")
    .lt("expires_at", nowIso)
    .limit(limit);

  if (listErr) {
    throw new Error(`list expired oauth_pending_pages failed: ${listErr.message}`);
  }

  for (const row of (rows ?? []) as ExpiredPendingRow[]) {
    try {
      const { error: delRowErr } = await db
        .from("oauth_pending_pages")
        .delete()
        .eq("id", row.id);
      if (delRowErr) throw new Error(delRowErr.message);

      if (row.user_token_secret_id) {
        const { error: delSecErr } = await db.rpc("delete_social_secret", {
          p_secret_id: row.user_token_secret_id,
        });
        if (delSecErr) throw new Error(delSecErr.message);
      }

      summary.deleted++;
    } catch (e) {
      summary.errors++;
      log.error("cleanup expired pending page failed", {
        pending_id: row.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return summary;
}
