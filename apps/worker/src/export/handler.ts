import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AppError,
  EXPORT_MAX_FILE_LINKS,
  EXPORT_MAX_ROWS_PER_TABLE,
  EXPORT_RETENTION_DAYS,
  EXPORT_TABLES,
  exportObjectKey,
  orgFilesPrefix,
  type Logger,
} from "@growth-os/shared";
import type { Handler } from "../runner";
import type { FileStore } from "../r2";
import { buildZip, type ZipEntry } from "./zip";

/** Largest export we build in memory. Past this the job fails with a plain message instead of risking the worker. */
export const EXPORT_MAX_BYTES = 300 * 1024 * 1024;

export interface ExportOrg {
  id: string;
  name: string;
  slug: string;
  status: string;
  suspendedReason: string | null;
}

/** Everything the export needs from the database. The real one calls the service-role-only functions. */
export interface ExportStore {
  org(orgId: string): Promise<ExportOrg | null>;
  tableRows(orgId: string, table: string, omit: readonly string[], limit: number): Promise<{ rows: unknown[]; total: number }>;
  members(orgId: string): Promise<unknown[]>;
  finish(jobId: string, key: string, sizeBytes: number, counts: Record<string, number>): Promise<void>;
}

export interface ExportDeps {
  store: ExportStore;
  files: Pick<FileStore, "list" | "put" | "signedGet">;
  now: () => Date;
  log: Logger;
}

const DAY = 24 * 3600;

/**
 * Builds the workspace export: one JSON file per table, the member list, a download link for every file in the
 * workspace's storage folder (uploaded and generated), and a README. Written back into that folder. Never includes
 * secrets: the columns named in EXPORT_TABLES are left out and some tables are never readable.
 * Credits: none. A failure leaves the job `failed` with the reason; nothing is half-published.
 */
export function dataExportHandler(deps: ExportDeps): Handler {
  const { store, files, log } = deps;
  return async ({ job, heartbeat }) => {
    // The job row decides the workspace. Re-check it still exists and may be exported.
    const org = await store.org(job.org_id);
    if (!org) throw new AppError("NOT_FOUND", "This workspace no longer exists.", 404);
    const exportable = org.status === "active" || (org.status === "suspended" && org.suspendedReason === "deletion");
    if (!exportable) throw new AppError("FORBIDDEN", "This workspace is suspended, so it cannot be exported.", 403);

    const now = deps.now();
    const entries: ZipEntry[] = [];
    const counts: Record<string, number> = {};
    const cut: Record<string, { written: number; total: number }> = {};
    let bytes = 0;
    const add = (name: string, text: string) => {
      const data = Buffer.from(text, "utf8");
      bytes += data.length;
      if (bytes > EXPORT_MAX_BYTES) {
        throw new AppError("VALIDATION_ERROR", "This workspace is too large to export in one file. Please contact support and we will prepare it for you.", 413);
      }
      entries.push({ name, data });
    };

    const steps = EXPORT_TABLES.length + 3;
    let done = 0;
    for (const spec of EXPORT_TABLES) {
      await heartbeat({ percent: Math.round((done++ / steps) * 90), label: `Reading ${spec.table.replace(/_/g, " ")}` });
      const { rows, total } = await store.tableRows(job.org_id, spec.table, spec.omit ?? [], EXPORT_MAX_ROWS_PER_TABLE);
      counts[spec.table] = total;
      if (rows.length < total) cut[spec.table] = { written: rows.length, total };
      add(`data/${spec.table}.json`, JSON.stringify(rows, null, 2));
    }

    await heartbeat({ percent: Math.round((done++ / steps) * 90), label: "Reading members" });
    const members = await store.members(job.org_id);
    counts.members = members.length;
    add("data/members.json", JSON.stringify(members, null, 2));

    await heartbeat({ percent: Math.round((done++ / steps) * 90), label: "Making download links for your files" });
    const prefix = orgFilesPrefix(job.org_id);
    const listed = await files.list(prefix);
    if (listed.some((k) => !k.startsWith(prefix))) throw new Error(`storage returned a key outside ${prefix}`);
    const own = listed.filter((k) => !k.startsWith(`${prefix}exports/`)).sort();
    const links = [];
    for (const path of own.slice(0, EXPORT_MAX_FILE_LINKS)) {
      links.push({ path, download_url: await files.signedGet(path, EXPORT_RETENTION_DAYS * DAY) });
    }
    counts.files = own.length;
    if (links.length < own.length) cut.files = { written: links.length, total: own.length };
    add(
      "media/download-links.json",
      JSON.stringify(
        {
          note: `Each link downloads one file and stops working ${EXPORT_RETENTION_DAYS} days after this export was made. data/media_assets.json has the original names of uploaded files.`,
          files: links,
        },
        null,
        2,
      ),
    );

    add("README.txt", readme(org, now, counts, cut));

    await heartbeat({ percent: 94, label: "Packing the zip" });
    const zip = buildZip(entries, now);
    // A random name: the job id is visible to members, and this file is for owners and admins only.
    const key = exportObjectKey(job.org_id, randomUUID(), now);
    await heartbeat({ percent: 97, label: "Saving" });
    await files.put(key, zip, "application/zip");
    // The file is stored; only now is the export marked ready (and the person told).
    await store.finish(job.id, key, zip.length, counts);
    log.info("export ready", { org_id: job.org_id, job_id: job.id, bytes: zip.length, tables: EXPORT_TABLES.length });
    return { output: { sizeBytes: zip.length } };
  };
}

function readme(org: ExportOrg, now: Date, counts: Record<string, number>, cut: Record<string, { written: number; total: number }>): string {
  const lines = [
    `Export of the workspace "${org.name}" (${org.slug})`,
    `Made on ${now.toISOString()}`,
    "",
    "Keep this file private: the links inside open your files without signing in.",
    "",
    "What is inside",
    "  data/*.json            one file per kind of record, as it is stored (dates in UTC)",
    "  data/members.json      the people in the workspace, with the name and email they signed up with",
    "  media/download-links.json  a download link for every file you uploaded or generated",
    "",
    `The download links stop working ${EXPORT_RETENTION_DAYS} days after this export was made. Download the files you need before then.`,
    "",
    "What is not inside",
    "  Passwords, sign-in codes, channel logins and payment-card details.",
    "  Slack and webhook addresses used for alerts.",
    "  Each person's own notifications and settings.",
    "",
    "Number of records",
    ...Object.entries(counts).map(([k, n]) => `  ${k}: ${n}`),
  ];
  const cutLines = Object.entries(cut);
  if (cutLines.length > 0) {
    lines.push("", "Some lists are longer than one export can hold. Ask support for the full data:");
    for (const [k, c] of cutLines) lines.push(`  ${k}: ${c.written} of ${c.total} written`);
  }
  return lines.join("\n") + "\n";
}

/** The database side of an export: service-role-only functions. */
export function supabaseExportStore(db: SupabaseClient): ExportStore {
  const fail = (what: string, e: { message: string }) => {
    throw new Error(`${what}: ${e.message}`);
  };
  return {
    async org(orgId) {
      const { data, error } = await db.from("organizations").select("id, name, slug, status, suspended_reason").eq("id", orgId).maybeSingle();
      if (error) fail("load workspace", error);
      if (!data) return null;
      return { id: data.id, name: data.name, slug: data.slug, status: data.status, suspendedReason: data.suspended_reason ?? null };
    },
    async tableRows(orgId, table, omit, limit) {
      const { data, error } = await db.rpc("export_table_rows", { p_org: orgId, p_table: table, p_omit: [...omit], p_limit: limit });
      if (error) fail(`read ${table}`, error);
      const row = (data as { rows: unknown[]; total: number | string }[] | null)?.[0];
      return { rows: row?.rows ?? [], total: Number(row?.total ?? 0) };
    },
    async members(orgId) {
      const { data, error } = await db.rpc("export_members", { p_org: orgId });
      if (error) fail("read members", error);
      return (data as unknown[] | null) ?? [];
    },
    async finish(jobId, key, sizeBytes, counts) {
      const { error } = await db.rpc("data_export_finish", { p_job: jobId, p_key: key, p_size: sizeBytes, p_counts: counts });
      if (error) fail("mark export ready", error);
    },
  };
}
