import type { SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "./runner";

/**
 * Every 15 minutes: remove Facebook / Instagram "choose your Page" steps that were never finished (they expire after
 * 10 minutes). The database function deletes the row and the encrypted Meta login token held with it.
 */
export async function cleanupExpiredPendingSelections(db: SupabaseClient, log: Logger, limit = 200) {
  const { data, error } = await db.rpc("meta_pending_purge", { p_limit: limit });
  if (error) {
    log.error("cleanup of expired meta selections failed", { error: error.message });
    return { deleted: 0, errors: 1 };
  }
  return { deleted: typeof data === "number" ? data : 0, errors: 0 };
}
