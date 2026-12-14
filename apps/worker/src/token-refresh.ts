import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "./runner";

const EXPIRING_WITHIN_MS = 15 * 60 * 1000;

interface ExpiringConnection {
  id: string;
  org_id: string;
  platform: string;
  token_secret_id: string | null;
  refresh_secret_id: string | null;
}

/**
 * Refresh YouTube OAuth access tokens expiring within 15 minutes.
 * Marks status='expired' if Google rejects the refresh token. Never logs tokens.
 */
export async function refreshExpiringYouTubeTokens(
  db: SupabaseClient,
  env: NodeJS.ProcessEnv,
  log: Logger,
  limit = 100,
) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const summary = { refreshed: 0, expired: 0, errors: 0 };

  if (!clientId || !clientSecret) {
    log.warn("skipping youtube token refresh: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is not set");
    return summary;
  }

  const cutoffIso = new Date(Date.now() + EXPIRING_WITHIN_MS).toISOString();
  const { data: rows, error: listErr } = await db
    .from("social_connections")
    .select("id, org_id, platform, token_secret_id, refresh_secret_id")
    .eq("platform", "youtube")
    .eq("status", "connected")
    .not("refresh_secret_id", "is", null)
    .lte("expires_at", cutoffIso)
    .limit(limit);

  if (listErr) {
    throw new Error(`list expiring youtube tokens failed: ${listErr.message}`);
  }

  for (const conn of (rows ?? []) as ExpiringConnection[]) {
    try {
      if (!conn.refresh_secret_id) continue;

      const { data: refreshSecret, error: secErr } = await db.rpc(
        "get_social_secret",
        { p_secret_id: conn.refresh_secret_id },
      );
      if (secErr || typeof refreshSecret !== "string" || !refreshSecret) {
        await db
          .from("social_connections")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", conn.id);
        summary.expired++;
        log.warn("youtube refresh secret missing; marked expired", {
          connection_id: conn.id,
          org_id: conn.org_id,
        });
        continue;
      }

      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshSecret,
          client_id: clientId,
          client_secret: clientSecret,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        if (errBody.error === "invalid_grant" || errBody.error === "invalid_token") {
          await db
            .from("social_connections")
            .update({ status: "expired", updated_at: new Date().toISOString() })
            .eq("id", conn.id);
          summary.expired++;
          log.warn("youtube refresh token rejected; marked expired", {
            connection_id: conn.id,
            org_id: conn.org_id,
            status: res.status,
            oauth_error: errBody.error,
          });
          continue;
        }
        throw new Error(
          `Google token refresh HTTP ${res.status}${errBody.error ? ` (${errBody.error})` : ""}`,
        );
      }

      const payload = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!payload.access_token) {
        throw new Error("Google token refresh returned no access_token");
      }

      const { data: newTokenId, error: storeErr } = await db.rpc(
        "store_social_secret",
        {
          p_secret: payload.access_token,
          p_name: `social_access:${randomUUID()}`,
        },
      );
      if (storeErr || !newTokenId) {
        throw new Error(`store_social_secret failed: ${storeErr?.message ?? "no id"}`);
      }

      let nextRefreshId = conn.refresh_secret_id;
      let oldRefreshToDelete: string | null = null;
      if (payload.refresh_token) {
        const { data: newRefId, error: storeRefErr } = await db.rpc(
          "store_social_secret",
          {
            p_secret: payload.refresh_token,
            p_name: `social_refresh:${randomUUID()}`,
          },
        );
        if (!storeRefErr && newRefId) {
          oldRefreshToDelete = conn.refresh_secret_id;
          nextRefreshId = newRefId;
        }
      }

      const nextExpiresAt = payload.expires_in
        ? new Date(Date.now() + payload.expires_in * 1000).toISOString()
        : null;

      const { error: updErr } = await db
        .from("social_connections")
        .update({
          token_secret_id: newTokenId,
          refresh_secret_id: nextRefreshId,
          expires_at: nextExpiresAt,
          updated_at: new Date().toISOString(),
        })
        .eq("id", conn.id);
      if (updErr) {
        throw new Error(`update social_connections failed: ${updErr.message}`);
      }

      if (conn.token_secret_id) {
        await db.rpc("delete_social_secret", {
          p_secret_id: conn.token_secret_id,
        });
      }
      if (oldRefreshToDelete) {
        await db.rpc("delete_social_secret", {
          p_secret_id: oldRefreshToDelete,
        });
      }

      summary.refreshed++;
    } catch (e) {
      summary.errors++;
      log.error("youtube token refresh failed", {
        connection_id: conn.id,
        org_id: conn.org_id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return summary;
}
