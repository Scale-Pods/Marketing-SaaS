import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXPORT_EXCLUDED,
  EXPORT_TABLES,
  exportDownloadName,
  exportObjectKey,
  isUuid,
  orgFilesPrefix,
} from "../src/workspace-data";

const ORG = "a0000000-0000-4000-8000-000000000001";
const TOKEN = "b0000000-0000-4000-8000-000000000002";

// A path that deletes files is built only from a real workspace id.
assert.equal(orgFilesPrefix(ORG), `org/${ORG}/`);
assert.equal(orgFilesPrefix(ORG.toUpperCase()), `org/${ORG}/`);
for (const bad of ["", "org", "*", ".", "../x", `${ORG}/`, `${ORG}/..`, "a0000000", `${ORG}x`, " " + ORG, "00000000-0000-0000-0000-00000000000"]) {
  assert.throws(() => orgFilesPrefix(bad), `must refuse ${JSON.stringify(bad)}`);
}
assert.equal(isUuid(ORG), true);
assert.equal(isUuid("nope"), false);

// An export file lives inside its workspace's folder, so deleting the workspace deletes it too. Its name carries a
// random part, so someone who knows the time and the job still cannot work out where it is.
const key = exportObjectKey(ORG, TOKEN, new Date("2026-12-11T09:30:15.000Z"));
assert.equal(key, `org/${ORG}/exports/20261211T093015-${TOKEN}.zip`);
assert.ok(key.startsWith(orgFilesPrefix(ORG)));
assert.throws(() => exportObjectKey(ORG, "../../etc", new Date()));
assert.throws(() => exportObjectKey("bad", TOKEN, new Date()));

// The saved file name cannot carry a path or odd characters.
assert.equal(exportDownloadName("acme-co", new Date("2026-12-11T00:00:00Z")), "acme-co-export-2026-12-11.zip");
assert.equal(exportDownloadName("../../x y!", new Date("2026-12-11T00:00:00Z")), "xy-export-2026-12-11.zip");
assert.equal(exportDownloadName("!!!", new Date("2026-12-11T00:00:00Z")), "workspace-export-2026-12-11.zip");

// Nothing is listed twice, and nothing is both exported and excluded.
const exported = EXPORT_TABLES.map((t) => t.table);
assert.equal(new Set(exported).size, exported.length, "a table is listed twice");
for (const t of exported) assert.equal(t in EXPORT_EXCLUDED, false, `${t} is both exported and excluded`);

// Hashes, pointers to stored secrets and addresses that work as passwords never leave.
const omit = (table: string) => [...(EXPORT_TABLES.find((t) => t.table === table)?.omit ?? [])].sort();
assert.deepEqual(omit("invitations"), ["token_hash"]);
assert.deepEqual(omit("client_people"), ["token_expires_at", "token_hash"]);
assert.deepEqual(omit("blog_sites"), ["key_hash", "secret_id"]);
assert.deepEqual(omit("trend_rules"), ["target"]);
for (const secret of ["social_account_credentials", "oauth_pending_pages", "social_connect_states"]) {
  assert.ok(secret in EXPORT_EXCLUDED, `${secret} holds login secrets and must never be exported`);
}

// Every table in the migrations is either exported or deliberately left out (with a reason).
// A new table that nobody decided about fails here.
const dir = join(__dirname, "..", "..", "db", "supabase", "migrations");
const created = new Set<string>();
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql"))) {
  const sql = readFileSync(join(dir, f), "utf8");
  for (const m of sql.matchAll(/create table (?:if not exists )?public\.([a-z_][a-z0-9_]*)/gi)) created.add(m[1]!.toLowerCase());
}
assert.ok(created.size > 60, `expected to find the tables, found ${created.size}`);
const undecided = [...created].filter((t) => !exported.includes(t) && !(t in EXPORT_EXCLUDED));
assert.deepEqual(undecided, [], `tables not in EXPORT_TABLES or EXPORT_EXCLUDED: ${undecided.join(", ")}`);
const unknown = [...exported, ...Object.keys(EXPORT_EXCLUDED)].filter((t) => !created.has(t));
assert.deepEqual(unknown, [], `listed but no such table: ${unknown.join(", ")}`);
for (const [t, why] of Object.entries(EXPORT_EXCLUDED)) assert.ok(why.length > 10, `${t} needs a reason`);

console.info("✓ workspace data tests PASSED");
