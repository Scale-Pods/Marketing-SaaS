import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { getProvider } from "./providers/index.ts";
import { RefreshRejectedError } from "./providers/types.ts";

export interface RefreshableConnection {
  id: string;
  platform: string;
  status: string;
  token_secret_id: string | null;
  refresh_secret_id: string | null;
  expires_at: string | null;
}

export type FreshTokenResult =
  | { ok: true; accessToken: string }
  | { ok: false; status: number; error: string };

const DEFAULT_BUFFER_MS = 5 * 60 * 1000;

/**
 * Return a valid access token for a connection, refreshing via Vault + provider
 * if expired or expiring soon. Marks status='expired' if the refresh token is rejected.
 */
export async function ensureFreshAccessToken(
  admin: SupabaseClient,
  conn: RefreshableConnection,
  bufferMs = DEFAULT_BUFFER_MS,
): Promise<FreshTokenResult> {
  if (conn.status !== "connected") {
    return { ok: false, status: 400, error: "Reconnect needed" };
  }

  const expiresMs = conn.expires_at ? new Date(conn.expires_at).getTime() : null;
  const needsRefresh =
    !conn.token_secret_id ||
    (expiresMs !== null && expiresMs - Date.now() <= bufferMs);

  if (!needsRefresh && conn.token_secret_id) {
    const { data: secret, error } = await admin.rpc("get_social_secret", {
      p_secret_id: conn.token_secret_id,
    });
    if (error || typeof secret !== "string" || !secret) {
      return { ok: false, status: 500, error: "Token missing" };
    }
    return { ok: true, accessToken: secret };
  }

  const provider = getProvider(conn.platform);
  if (!conn.refresh_secret_id || !provider.refreshToken) {
    if (expiresMs !== null && expiresMs <= Date.now()) {
      await admin
        .from("social_connections")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", conn.id);
      return { ok: false, status: 401, error: "Reconnect needed" };
    }
    if (!conn.token_secret_id) {
      return { ok: false, status: 400, error: "Token missing" };
    }
    const { data: secret, error } = await admin.rpc("get_social_secret", {
      p_secret_id: conn.token_secret_id,
    });
    if (error || typeof secret !== "string" || !secret) {
      return { ok: false, status: 500, error: "Token missing" };
    }
    return { ok: true, accessToken: secret };
  }

  const { data: refreshSecret, error: refErr } = await admin.rpc(
    "get_social_secret",
    { p_secret_id: conn.refresh_secret_id },
  );
  if (refErr || typeof refreshSecret !== "string" || !refreshSecret) {
    await admin
      .from("social_connections")
      .update({ status: "expired", updated_at: new Date().toISOString() })
      .eq("id", conn.id);
    return { ok: false, status: 401, error: "Reconnect needed" };
  }

  let fresh;
  try {
    fresh = await provider.refreshToken(refreshSecret);
  } catch (e) {
    if (e instanceof RefreshRejectedError) {
      await admin
        .from("social_connections")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", conn.id);
      return { ok: false, status: 401, error: "Reconnect needed" };
    }
    throw e;
  }

  const { data: newTokenId, error: storeErr } = await admin.rpc(
    "store_social_secret",
    {
      p_secret: fresh.accessToken,
      p_name: `social_access:${crypto.randomUUID()}`,
    },
  );
  if (storeErr || !newTokenId) {
    return { ok: false, status: 500, error: "Could not store refreshed token" };
  }

  let nextRefreshId = conn.refresh_secret_id;
  let oldRefreshToDelete: string | null = null;
  if (fresh.refreshToken) {
    const { data: newRefId, error: storeRefErr } = await admin.rpc(
      "store_social_secret",
      {
        p_secret: fresh.refreshToken,
        p_name: `social_refresh:${crypto.randomUUID()}`,
      },
    );
    if (!storeRefErr && newRefId) {
      oldRefreshToDelete = conn.refresh_secret_id;
      nextRefreshId = newRefId;
    }
  }

  const nextExpiresAt = fresh.expiresIn
    ? new Date(Date.now() + fresh.expiresIn * 1000).toISOString()
    : null;

  const { error: updErr } = await admin
    .from("social_connections")
    .update({
      token_secret_id: newTokenId,
      refresh_secret_id: nextRefreshId,
      expires_at: nextExpiresAt,
      status: "connected",
      updated_at: new Date().toISOString(),
    })
    .eq("id", conn.id);

  if (updErr) {
    return { ok: false, status: 500, error: "Could not update connection" };
  }

  if (conn.token_secret_id) {
    await admin.rpc("delete_social_secret", {
      p_secret_id: conn.token_secret_id,
    });
  }
  if (oldRefreshToDelete) {
    await admin.rpc("delete_social_secret", {
      p_secret_id: oldRefreshToDelete,
    });
  }

  return { ok: true, accessToken: fresh.accessToken };
}
