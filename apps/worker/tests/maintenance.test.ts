import assert from "node:assert/strict";
import { orgFilesPrefix, type Logger } from "@growth-os/shared";
import { deleteWorkspaceFiles, runWorkspaceMaintenance, type MaintenanceStore } from "../src/export/maintenance";

const A = "a0000000-0000-4000-8000-000000000001";
const B = "b0000000-0000-4000-8000-000000000002";
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet } as unknown as Logger;

/** An in-memory bucket. `stuck` keys survive a delete, to prove a leftover is caught. */
function bucket(initial: string[], stuck: string[] = []) {
  const keys = new Set(initial);
  const deleted: string[] = [];
  return {
    keys,
    deleted,
    async list(prefix: string) {
      return [...keys].filter((k) => k.startsWith(prefix));
    },
    async deleteMany(ks: string[]) {
      for (const k of ks) {
        deleted.push(k);
        if (!stuck.includes(k)) keys.delete(k);
      }
    },
  };
}

async function main() {
  // Deleting a workspace's files touches that workspace's folder and nothing else.
  {
    const b = bucket([`org/${A}/brand/x/logo.png`, `org/${A}/exports/e.zip`, `org/${B}/brand/y/logo.png`, `org/${A}-evil/x.png`, "org/other/z"]);
    assert.equal(await deleteWorkspaceFiles(b, A), 2);
    assert.deepEqual([...b.keys].sort(), [`org/${A}-evil/x.png`, `org/${B}/brand/y/logo.png`, "org/other/z"].sort());
  }
  // An empty folder is fine; a bad id never reaches storage; a leftover is a failure.
  assert.equal(await deleteWorkspaceFiles(bucket([]), A), 0);
  await assert.rejects(deleteWorkspaceFiles(bucket(["org/x"]), ""), /Not a workspace id/);
  await assert.rejects(deleteWorkspaceFiles(bucket(["org/x"]), "*"), /Not a workspace id/);
  await assert.rejects(deleteWorkspaceFiles(bucket([`org/${A}/a.png`], [`org/${A}/a.png`]), A), /still in storage/);
  // Storage answering with a key outside the folder stops everything before any delete.
  {
    const b = bucket([`org/${A}/a.png`]);
    b.list = async () => [`org/${A}/a.png`, `org/${B}/secret.png`];
    await assert.rejects(deleteWorkspaceFiles(b, A), /outside/);
    assert.equal(b.deleted.length, 0);
  }

  function store(over: Partial<MaintenanceStore> = {}) {
    const log = { expired: [] as string[], started: [] as string[], finalized: [] as { id: string; files: number }[] };
    const s: MaintenanceStore = {
      exportsDueForExpiry: async () => [],
      markExportExpired: async (id) => void log.expired.push(id),
      workspacesDueForDeletion: async () => [],
      connectionsToRevoke: async () => [],
      beginWorkspaceDeletion: async (id) => void log.started.push(id),
      finalizeWorkspaceDeletion: async (id, files) => void log.finalized.push({ id, files }),
      ...over,
    };
    return { s, log };
  }

  // Expired exports: the file goes first, then the mark.
  {
    const b = bucket([`org/${A}/exports/e1.zip`, `org/${A}/brand/x.png`]);
    const { s, log } = store({ exportsDueForExpiry: async () => [{ id: "e1", orgId: A, objectKey: `org/${A}/exports/e1.zip` }] });
    const r = await runWorkspaceMaintenance({ store: s, files: b, log: quiet });
    assert.equal(r.exportsExpired, 1);
    assert.deepEqual(log.expired, ["e1"]);
    assert.deepEqual([...b.keys], [`org/${A}/brand/x.png`], "only the export file was removed");
  }
  // An export pointing outside its own exports folder is not deleted and not marked, and is reported.
  {
    const b = bucket([`org/${B}/brand/y.png`]);
    const { s, log } = store({ exportsDueForExpiry: async () => [{ id: "e2", orgId: A, objectKey: `org/${B}/brand/y.png` }] });
    const r = await runWorkspaceMaintenance({ store: s, files: b, log: quiet });
    assert.equal(r.exportsExpired, 0);
    assert.equal(r.failures.length, 1);
    assert.equal(b.keys.size, 1);
    assert.deepEqual(log.expired, []);
  }
  // A failed delete leaves the export unmarked so the next run finds it again.
  {
    const b = bucket([`org/${A}/exports/e3.zip`]);
    b.deleteMany = async () => {
      throw new Error("storage down");
    };
    const { s, log } = store({ exportsDueForExpiry: async () => [{ id: "e3", orgId: A, objectKey: `org/${A}/exports/e3.zip` }] });
    const r = await runWorkspaceMaintenance({ store: s, files: b, log: quiet });
    assert.equal(r.exportsExpired, 0);
    assert.deepEqual(log.expired, []);
    assert.match(r.failures[0]!, /storage down/);
  }

  // Workspaces due: claimed first, then files, rows only after the files are proven gone.
  {
    const b = bucket([`org/${A}/a.png`, `org/${B}/b.png`]);
    const { s, log } = store({ workspacesDueForDeletion: async () => [{ id: A, slug: "a" }] });
    const r = await runWorkspaceMaintenance({ store: s, files: b, log: quiet });
    assert.equal(r.workspacesDeleted, 1);
    assert.deepEqual(log.started, [A]);
    assert.deepEqual(log.finalized, [{ id: A, files: 1 }]);
    assert.deepEqual([...b.keys], [`org/${B}/b.png`]);
  }
  // The database refusing to start (the owner cancelled in the meantime, or a plan is being charged again) means not
  // one file is touched.
  {
    const b = bucket([`org/${A}/a.png`]);
    const { s, log } = store({
      workspacesDueForDeletion: async () => [{ id: A, slug: "a" }],
      beginWorkspaceDeletion: async () => {
        throw new Error("NOT_DUE");
      },
    });
    const r = await runWorkspaceMaintenance({ store: s, files: b, log: quiet });
    assert.equal(r.workspacesDeleted, 0);
    assert.equal(b.deleted.length, 0, "no file is deleted");
    assert.deepEqual(log.finalized, []);
    assert.match(r.failures[0]!, /NOT_DUE/);
  }
  // Files that will not go: the rows are NOT deleted, the other workspace is still handled.
  {
    const b = bucket([`org/${A}/a.png`, `org/${B}/b.png`], [`org/${A}/a.png`]);
    const { s, log } = store({ workspacesDueForDeletion: async () => [{ id: A, slug: "a" }, { id: B, slug: "b" }] });
    const r = await runWorkspaceMaintenance({ store: s, files: b, log: quiet });
    assert.equal(r.workspacesDeleted, 1);
    assert.deepEqual(log.finalized.map((f) => f.id), [B], "A's rows stay until its files are gone");
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0]!, /workspace a /);
  }
  // The platforms are told to drop our access after the claim and before the rows (and their stored logins) go.
  // One platform refusing does not keep the workspace alive: our copy of the login is deleted either way.
  {
    const order: string[] = [];
    const account = (id: string, provider: string) => ({ socialAccountId: id, provider, providerAccountId: `p-${id}`, platform: "youtube" });
    const { s } = store({
      workspacesDueForDeletion: async () => [{ id: A, slug: "a" }],
      beginWorkspaceDeletion: async () => void order.push("claim"),
      connectionsToRevoke: async () => [account("s1", "direct"), account("s2", "direct"), account("s3", "other")],
      finalizeWorkspaceDeletion: async () => void order.push("rows"),
    });
    const revoke = async (a: { socialAccountId: string }) => {
      order.push(`revoke ${a.socialAccountId}`);
      if (a.socialAccountId === "s1") throw new Error("platform down");
    };
    const r = await runWorkspaceMaintenance({ store: s, files: bucket([]), log: quiet, platforms: { name: "direct", revoke } });
    assert.equal(r.workspacesDeleted, 1);
    assert.deepEqual(order, ["claim", "revoke s1", "revoke s2", "rows"], "only logins made with this provider are revoked");
  }
  assert.equal(orgFilesPrefix(A), `org/${A}/`);

  console.info("✓ maintenance tests PASSED");
}
void main();
