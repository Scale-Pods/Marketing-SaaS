import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_META_GRAPH_VERSION,
  checkMetaTokenHealth,
} from "@growth-os/social";
import { supabaseCredentialStore } from "@growth-os/db";
import type { Logger } from "./runner";

interface MetaAccountRow {
  id: string;
  org_id: string;
  platform: "facebook" | "instagram";
  provider_account_id: string;
}

/**
 * Scheduled health check for Facebook Page and Instagram Unified Login accounts.
 * Requires two consecutive documented invalid-token checks before marking needs_reconnect.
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
    .from("social_accounts")
    .select("id, org_id, platform, provider_account_id")
    .eq("provider", "direct")
    .in("platform", ["facebook", "instagram"])
    .eq("status", "active")
    .limit(limit);

  if (listErr) {
    throw new Error(`list meta accounts failed: ${listErr.message}`);
  }

  const credsStore = supabaseCredentialStore(db);

  for (const acct of (rows ?? []) as MetaAccountRow[]) {
    try {
      const creds = await credsStore.load(acct.id);
      if (!creds?.accessToken) {
        summary.errors++;
        continue;
      }

      const { data: credMeta } = await db
        .from("social_account_credentials")
        .select("health_fail_count")
        .eq("social_account_id", acct.id)
        .maybeSingle();

      const currentFails =
        typeof (credMeta as { health_fail_count?: number } | null)?.health_fail_count === "number"
          ? (credMeta as { health_fail_count: number }).health_fail_count
          : 0;

      const res = await checkMetaTokenHealth({
        fetch: (u, init) => fetch(u, init),
        graphVersion,
        appId,
        appSecret,
        platform: acct.platform,
        accessToken: creds.accessToken,
        providerAccountId: acct.provider_account_id,
      });

      summary.checked++;

      if (res.ok) {
        if (currentFails > 0) {
          await db
            .from("social_account_credentials")
            .update({ health_fail_count: 0, updated_at: new Date().toISOString() })
            .eq("social_account_id", acct.id);
        }
        await db
          .from("social_accounts")
          .update({ last_checked_at: new Date().toISOString() })
          .eq("id", acct.id);
        continue;
      }

      if (!res.transient) {
        const nextFails = currentFails + 1;
        await db
          .from("social_account_credentials")
          .update({ health_fail_count: nextFails, updated_at: new Date().toISOString() })
          .eq("social_account_id", acct.id);

        if (nextFails >= 2) {
          await db
            .from("social_accounts")
            .update({ status: "needs_reconnect", last_checked_at: new Date().toISOString() })
            .eq("id", acct.id);
          summary.expired++;
          log.warn("meta token invalid on 2 consecutive checks; marked needs_reconnect", {
            account_id: acct.id,
            org_id: acct.org_id,
            platform: acct.platform,
          });
        } else {
          summary.flagged++;
        }
      }
    } catch (e) {
      summary.errors++;
      log.error("meta token health check failed", {
        account_id: acct.id,
        org_id: acct.org_id,
        platform: acct.platform,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return summary;
}

/**
 * Delete expired oauth_pending_pages rows (trg_oauth_pending_cleanup cleans up Vault secrets).
 */
export async function cleanupExpiredPendingPages(
  db: SupabaseClient,
  log: Logger,
  limit = 100,
) {
  const summary = { deleted: 0, errors: 0 };
  const nowIso = new Date().toISOString();

  const { data: deleted, error: delErr } = await db
    .from("oauth_pending_pages")
    .delete()
    .lt("expires_at", nowIso)
    .select("id")
    .limit(limit);

  if (delErr) {
    summary.errors++;
    log.error("cleanup expired pending pages failed", { error: delErr.message });
    return summary;
  }

  summary.deleted = deleted?.length ?? 0;
  return summary;
}
