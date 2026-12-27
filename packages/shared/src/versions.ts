import { z } from "zod";
import { ticketKey, type TicketStatus } from "./board";

/**
 * The versions of a task's work (V1, V2, ...) and the workspace's files. Who may add, decide and deliver is checked by
 * the database (migration 20261230000063).
 */

export const VERSION_FILES_MAX = 10;

export interface TicketVersion {
  id: string;
  number: number;
  note: string;
  createdBy: string | null;
  createdAt: string;
  /** Set when the checker accepts it or sends it back. */
  decision: "accepted" | "sent_back" | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
}

export const VERSION_STATES = { working: "Not sent yet", waiting: "Waiting to be checked", sent_back: "Sent back", accepted: "Accepted", replaced: "Replaced" } as const;
export type VersionState = keyof typeof VERSION_STATES;

export function versionState(v: Pick<TicketVersion, "number" | "decision">, newest: number, status: TicketStatus): VersionState {
  if (v.decision) return v.decision;
  if (v.number < newest) return "replaced";
  return status === "in_review" ? "waiting" : "working";
}

/** The version whose files are the finished work: the one accepted, while the task stays finished. */
export function finalVersion<T extends Pick<TicketVersion, "number" | "decision">>(versions: readonly T[], status: TicketStatus): T | null {
  if (status !== "done") return null;
  return versions.reduce<T | null>((best, v) => (v.decision === "accepted" && (!best || v.number > best.number) ? v : best), null);
}

export type FileType = "image" | "video" | "pdf" | "link";
/** No content type means a link. */
export const fileType = (contentType: string | null): FileType => (!contentType ? "link" : contentType.startsWith("video/") ? "video" : contentType === "application/pdf" ? "pdf" : "image");

export const FILE_SOURCES = {
  final: "Final files",
  version: "Other versions",
  attachment: "Task attachments",
  link: "Links",
  creative: "Creative Review",
} as const;
export type FileSource = keyof typeof FILE_SOURCES;

export interface WorkFile {
  id: string;
  source: FileSource;
  name: string;
  type: FileType;
  brandId: string | null;
  projectId: string | null;
  /** Null for a creative, which is not a task. */
  taskNumber: number | null;
  /** The task or creative it belongs to. */
  taskTitle: string;
  version: number | null;
  at: string;
  sizeBytes: number | null;
  /** Where "Download" or "Open" goes. */
  href: string | null;
  /** A short-lived picture link. */
  preview: string | null;
}

export interface FileFilters {
  search: string;
  brandId: string;
  projectId: string;
  source: FileSource | "";
}

/** Newest first. A brand's view includes what belongs to no particular brand. */
export function filterFiles<T extends WorkFile>(files: readonly T[], f: FileFilters): T[] {
  const q = f.search.trim().toLowerCase();
  return files
    .filter((x) => (!f.source || x.source === f.source) && (!f.brandId || x.brandId === f.brandId || x.brandId === null) && (!f.projectId || x.projectId === f.projectId))
    .filter((x) => !q || x.name.toLowerCase().includes(q) || x.taskTitle.toLowerCase().includes(q) || (x.taskNumber !== null && ticketKey(x.taskNumber).toLowerCase() === q))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export const addVersionSchema = z
  .object({
    ticketId: z.string().uuid(),
    note: z.string().trim().max(1000),
    files: z.array(z.object({ path: z.string().min(1).max(500), name: z.string().trim().max(200) }).strict()).min(1, "Add at least one file.").max(VERSION_FILES_MAX, `Add ${VERSION_FILES_MAX} files at most.`),
    /** Send it to be checked at once. */
    send: z.boolean(),
  })
  .strict();
