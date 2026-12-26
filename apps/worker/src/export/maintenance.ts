import type { SupabaseClient } from "@supabase/supabase-js";
import { orgFilesPrefix, type Logger } from "@growth-os/shared";
import type { FileStore } from "../r2";

export interface Connection {
  socialAccountId: string;
  provider: string;
  providerAccountId: string;
  platform: string;
}

/** The social provider this worker publishes through, if it can give access back. */
export interface Platforms {
  name: string;
  revoke(account: Connection): Promise<void>;
}

export interface MaintenanceStore {
  /** Exports whose 7 days are up (not yet marked expired). */
  exportsDueForExpiry(): Promise<{ id: string; orgId: string; objectKey: string | null }[]>;
  markExportExpired(id: string): Promise<void>;
  /** Workspaces whose 30-day wait is over. */
  workspacesDueForDeletion(): Promise<{ id: string; slug: string }[]>;
  /** Connected channels of one workspace that no other workspace also uses. */
  connectionsToRevoke(orgId: string): Promise<Connection[]>;
  /** Claims the workspace before any file is touched. From then on the owner can no longer cancel. */
  beginWorkspaceDeletion(orgId: string): Promise<void>;
  /** Deletes the rows. The database re-checks that the workspace is still due and claimed. */
  finalizeWorkspaceDeletion(orgId: string, filesRemoved: number): Promise<void>;
}

export interface MaintenanceSummary {
  exportsExpired: number;
  workspacesDeleted: number;
  failures: string[];
}

/**
 * Deletes every file of one workspace and proves it: lists the folder, deletes, lists again and fails if anything
 * is left. The prefix is built only from a real workspace id, and every key is checked against it before delete.
 */
export async function deleteWorkspaceFiles(files: Pick<FileStore, "list" | "deleteMany">, orgId: string): Promise<number> {
  const prefix = orgFilesPrefix(orgId);
  const keys = await files.list(prefix);
  const stray = keys.filter((k) => !k.startsWith(prefix));
  if (stray.length > 0) throw new Error(`storage returned ${stray.length} key(s) outside ${prefix}; refusing to delete anything`);
  if (keys.length > 0) await files.deleteMany(keys);
  const left = await files.list(prefix);
  if (left.length > 0) throw new Error(`${left.length} file(s) are still in storage after deleting ${prefix}`);
  return keys.length;
}

/**
 * Hourly housekeeping. Never stops at the first problem: each export and each workspace is handled on its own, every
 * failure is logged with ids and returned, and a workspace's rows are deleted only after its files are proven gone.
 */
export async function runWorkspaceMaintenance(deps: {
  store: MaintenanceStore;
  files: Pick<FileStore, "list" | "deleteMany">;
  log: Logger;
  platforms?: Platforms;
}): Promise<MaintenanceSummary> {
  const { store, files, log, platforms } = deps;
  const summary: MaintenanceSummary = { exportsExpired: 0, workspacesDeleted: 0, failures: [] };

  for (const e of await store.exportsDueForExpiry()) {
    try {
      // The file lives under its own workspace's exports folder. Anything else is not ours to delete.
      if (e.objectKey) {
        if (!e.objectKey.startsWith(`${orgFilesPrefix(e.orgId)}exports/`)) throw new Error("the export file is not inside its workspace's exports folder");
        await files.deleteMany([e.objectKey]);
      }
      await store.markExportExpired(e.id);
      summary.exportsExpired++;
    } catch (err) {
      const msg = `export ${e.id} (workspace ${e.orgId}): ${err instanceof Error ? err.message : String(err)}`;
      log.error("could not expire an export", { export_id: e.id, org_id: e.orgId, error: msg });
      summary.failures.push(msg);
    }
  }

  for (const w of await store.workspacesDueForDeletion()) {
    try {
      // Throws when the owner cancelled in the meantime, or a plan would still be charged: no file is touched then.
      await store.beginWorkspaceDeletion(w.id);
      // Best effort, as when a channel is disconnected by hand: a platform may be down or the login already dead, and
      // our stored login is deleted with the rows either way.
      for (const c of platforms ? await store.connectionsToRevoke(w.id) : []) {
        if (c.provider !== platforms!.name) continue;
        try {
          await platforms!.revoke(c);
        } catch (err) {
          log.warn("could not revoke access at the platform", { org_id: w.id, account_id: c.socialAccountId, error: err instanceof Error ? err.message : String(err) });
        }
      }
      const removed = await deleteWorkspaceFiles(files, w.id);
      await store.finalizeWorkspaceDeletion(w.id, removed);
      summary.workspacesDeleted++;
      log.warn("workspace deleted", { org_id: w.id, slug: w.slug, files_removed: removed });
    } catch (err) {
      const msg = `workspace ${w.slug} (${w.id}): ${err instanceof Error ? err.message : String(err)}`;
      log.error("could not delete a workspace", { org_id: w.id, error: msg });
      summary.failures.push(msg);
    }
  }
  return summary;
}

export function supabaseMaintenanceStore(db: SupabaseClient): MaintenanceStore {
  const fail = (what: string, e: { message: string }) => {
    throw new Error(`${what}: ${e.message}`);
  };
  return {
    async exportsDueForExpiry() {
      const { data, error } = await db.rpc("data_exports_due_for_expiry");
      if (error) fail("list expired exports", error);
      return ((data as { id: string; org_id: string; object_key: string | null }[] | null) ?? []).map((r) => ({ id: r.id, orgId: r.org_id, objectKey: r.object_key }));
    },
    async markExportExpired(id) {
      const { error } = await db.rpc("data_export_mark_expired", { p_id: id });
      if (error) fail("mark export expired", error);
    },
    async workspacesDueForDeletion() {
      const { data, error } = await db.rpc("workspaces_due_for_deletion");
      if (error) fail("list workspaces due for deletion", error);
      return (data as { id: string; slug: string }[] | null) ?? [];
    },
    async connectionsToRevoke(orgId) {
      const mine = await db.from("social_accounts").select("id, provider, provider_account_id, platform").eq("org_id", orgId).neq("status", "disconnected");
      if (mine.error) fail("list connected channels", mine.error);
      const rows = (mine.data ?? []) as { id: string; provider: string; provider_account_id: string; platform: string }[];
      if (rows.length === 0) return [];
      // Revoking can end access for the same login everywhere, so leave one that another workspace still uses.
      const others = await db
        .from("social_accounts")
        .select("provider, provider_account_id")
        .neq("org_id", orgId)
        .neq("status", "disconnected")
        .in("provider_account_id", rows.map((r) => r.provider_account_id));
      if (others.error) fail("check shared channels", others.error);
      const shared = new Set((others.data ?? []).map((r) => `${r.provider}:${r.provider_account_id}`));
      return rows
        .filter((r) => !shared.has(`${r.provider}:${r.provider_account_id}`))
        .map((r) => ({ socialAccountId: r.id, provider: r.provider, providerAccountId: r.provider_account_id, platform: r.platform }));
    },
    async beginWorkspaceDeletion(orgId) {
      const { error } = await db.rpc("begin_workspace_deletion", { p_org: orgId });
      if (error) fail("claim workspace for deletion", error);
    },
    async finalizeWorkspaceDeletion(orgId, filesRemoved) {
      const { error } = await db.rpc("finalize_workspace_deletion", { p_org: orgId, p_files_removed: filesRemoved });
      if (error) fail("delete workspace rows", error);
    },
  };
}
