import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { EXPORT_TABLES, orgFilesPrefix, type Logger } from "@growth-os/shared";
import { dataExportHandler, type ExportStore, type ExportOrg } from "../src/export/handler";

const ORG = "a0000000-0000-4000-8000-000000000001";
const JOB = "b0000000-0000-4000-8000-000000000002";
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet } as unknown as Logger;
const NOW = new Date("2026-12-26T09:30:15.000Z");
const job = { id: JOB, org_id: ORG, brand_id: null, kind: "data.export", status: "running" as const, input_ref: {}, created_by: null };

function readZip(zip: Buffer): Map<string, string> {
  const end = zip.length - 22;
  const count = zip.readUInt16LE(end + 10);
  let p = zip.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(p + 10);
    const csize = zip.readUInt32LE(p + 20);
    const nlen = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + csize);
    out.set(name, (method === 8 ? inflateRawSync(raw) : raw).toString("utf8"));
    p += 46 + nlen;
  }
  return out;
}

interface Setup {
  org?: ExportOrg | null;
  rowsFor?: (table: string) => { rows: unknown[]; total: number };
  keys?: string[];
}
function setup(o: Setup = {}) {
  const calls: { table: string; omit: readonly string[]; org: string }[] = [];
  const put: { key: string; body: Buffer; type: string }[] = [];
  const finished: { jobId: string; key: string; size: number; counts: Record<string, number> }[] = [];
  const signed: { key: string; seconds: number }[] = [];
  const listed: string[] = [];
  const store: ExportStore = {
    async org() {
      return o.org === undefined ? { id: ORG, name: "Acme Co", slug: "acme", status: "active", suspendedReason: null } : o.org;
    },
    async tableRows(org, table, omit) {
      calls.push({ table, omit, org });
      return o.rowsFor ? o.rowsFor(table) : { rows: [{ id: "1", table }], total: 1 };
    },
    async members() {
      return [{ email: "owner@acme.test", role: "owner" }];
    },
    async finish(jobId, key, size, counts) {
      finished.push({ jobId, key, size, counts });
    },
  };
  const files = {
    async list(prefix: string) {
      listed.push(prefix);
      return o.keys ?? [`org/${ORG}/brand/b/logo/logo.png`, `org/${ORG}/brand/b/studio/s/out.png`, `org/${ORG}/exports/old.zip`];
    },
    async put(key: string, body: Buffer, type: string) {
      put.push({ key, body, type });
    },
    async signedGet(key: string, seconds: number) {
      signed.push({ key, seconds });
      return `https://files.test/${encodeURIComponent(key)}?sig=abc`;
    },
  };
  const handler = dataExportHandler({ store, files, now: () => NOW, log: quiet });
  const run = () => handler({ job, heartbeat: async () => {} });
  return { calls, put, finished, signed, listed, run };
}

async function main() {
  // A normal export: every table is read for this workspace only, in one zip stored in the workspace folder.
  {
    const s = setup();
    const out = (await s.run()).output as { sizeBytes: number };
    assert.deepEqual(new Set(s.calls.map((c) => c.table)), new Set(EXPORT_TABLES.map((t) => t.table)), "every listed table is read");
    assert.ok(s.calls.every((c) => c.org === ORG), "only this workspace is read");
    assert.deepEqual(s.calls.find((c) => c.table === "invitations")!.omit, ["token_hash"], "secret hashes are asked to be left out");
    assert.equal(s.put.length, 1);
    assert.equal(s.put[0]!.type, "application/zip");
    assert.ok(s.put[0]!.key.startsWith(orgFilesPrefix(ORG) + "exports/"), "stored inside the workspace folder");
    assert.ok(!s.put[0]!.key.includes(JOB), "the file's address cannot be worked out from the job people can see");
    assert.deepEqual(Object.keys(out), ["sizeBytes"], "the job's output, which members can read, does not say where the file is");
    assert.equal(s.finished.length, 1, "marked ready exactly once, after the file was stored");
    assert.equal(s.finished[0]!.jobId, JOB);
    assert.equal(s.finished[0]!.key, s.put[0]!.key);
    assert.equal(s.finished[0]!.size, s.put[0]!.body.length);
    assert.equal(s.finished[0]!.counts.brands, 1);

    const files = readZip(s.put[0]!.body);
    for (const t of EXPORT_TABLES) assert.ok(files.has(`data/${t.table}.json`), `${t.table} is in the zip`);
    assert.ok(files.has("data/members.json") && files.has("media/download-links.json") && files.has("README.txt"));
    assert.deepEqual(s.listed, [orgFilesPrefix(ORG)], "only this workspace's folder is listed");
    const links = JSON.parse(files.get("media/download-links.json")!) as { files: { path: string; download_url: string }[] };
    assert.deepEqual(
      links.files.map((f) => f.path),
      [`org/${ORG}/brand/b/logo/logo.png`, `org/${ORG}/brand/b/studio/s/out.png`],
      "uploaded and generated files get a link; earlier exports do not",
    );
    assert.ok(s.signed.every((x) => x.seconds === 7 * 24 * 3600), "links last the 7 days the export does");
    const readme = files.get("README.txt")!;
    assert.match(readme, /Acme Co/);
    assert.match(readme, /7 days/);
    assert.match(readme, /brands: 1/);
    assert.match(readme, /files: 2/);
    assert.doesNotMatch(readme, /written/, "nothing was cut, so nothing is reported as cut");
  }

  // A list longer than the cap is reported, never silently shortened.
  {
    const s = setup({ rowsFor: (t) => ({ rows: [{ id: "1" }], total: t === "leads" ? 80_000 : 1 }) });
    await s.run();
    const readme = readZip(s.put[0]!.body).get("README.txt")!;
    assert.match(readme, /leads: 1 of 80000 written/);
    assert.equal(s.finished[0]!.counts.leads, 80_000, "the true total is recorded");
  }

  // Storage answering with another workspace's file never ends up as a link.
  {
    const s = setup({ keys: ["org/b0000000-0000-4000-8000-00000000000b/brand/x/secret.png"] });
    await assert.rejects(s.run(), /outside/);
    assert.equal(s.signed.length, 0);
    assert.equal(s.put.length, 0);
    assert.equal(s.finished.length, 0);
  }

  // Only a workspace that exists and is open (or waiting for deletion) can be exported.
  for (const bad of [null, { id: ORG, name: "x", slug: "x", status: "suspended", suspendedReason: null }, { id: ORG, name: "x", slug: "x", status: "deleted", suspendedReason: null }] as (ExportOrg | null)[]) {
    const s = setup({ org: bad });
    await assert.rejects(s.run(), /no longer exists|suspended/);
    assert.equal(s.put.length, 0, "nothing is stored");
    assert.equal(s.finished.length, 0, "nothing is marked ready");
  }
  {
    const s = setup({ org: { id: ORG, name: "Acme Co", slug: "acme", status: "suspended", suspendedReason: "deletion" } });
    await s.run();
    assert.equal(s.finished.length, 1, "a workspace waiting for deletion can still be exported");
  }

  // A database failure stops the export: no file, no "ready".
  {
    const never = async () => {
      throw new Error("must not be called");
    };
    const broken = dataExportHandler({
      store: {
        org: async () => ({ id: ORG, name: "a", slug: "a", status: "active", suspendedReason: null }),
        tableRows: async () => {
          throw new Error("read brands: boom");
        },
        members: async () => [],
        finish: never,
      },
      files: { list: async () => [], put: never, signedGet: async () => "" },
      now: () => NOW,
      log: quiet,
    });
    await assert.rejects(broken({ job, heartbeat: async () => {} }), /boom/);
  }

  console.info("✓ export tests PASSED");
}
void main();
