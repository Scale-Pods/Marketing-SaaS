import assert from "node:assert/strict";
import {
  VERSION_FILES_MAX, addVersionSchema, buildObjectKey, fileType, filterFiles, finalVersion, parseObjectKey, validateUploadRequest, versionState,
  type TicketVersion, type WorkFile,
} from "../src";

const uuid = "11111111-1111-4111-8111-111111111111";
const version = (number: number, over: Partial<TicketVersion> = {}): TicketVersion => ({
  id: `v${number}`, number, note: "", createdBy: null, createdAt: "2026-12-01T00:00:00Z", decision: null, decisionNote: null, decidedBy: null, decidedAt: null, ...over,
});

// ---- where a version stands ----
assert.equal(versionState(version(1), 1, "in_progress"), "working", "the newest, not yet sent");
assert.equal(versionState(version(1), 1, "in_review"), "waiting");
assert.equal(versionState(version(1), 2, "in_review"), "replaced", "a newer one took its place");
assert.equal(versionState(version(1, { decision: "sent_back" }), 2, "in_review"), "sent_back");
assert.equal(versionState(version(2, { decision: "accepted" }), 2, "done"), "accepted");

// ---- the final one is the accepted version of a finished task ----
const history = [version(1, { decision: "sent_back" }), version(2, { decision: "accepted" }), version(3)];
assert.equal(finalVersion(history, "done")?.number, 2);
assert.equal(finalVersion(history, "in_progress"), null, "a reopened task has no final files yet");
assert.equal(finalVersion([version(1)], "done"), null);

// ---- what kind of file ----
assert.equal(fileType("image/png"), "image");
assert.equal(fileType("video/quicktime"), "video");
assert.equal(fileType("application/pdf"), "pdf");
assert.equal(fileType(null), "link");

// ---- finding files ----
const file = (id: string, over: Partial<WorkFile> = {}): WorkFile => ({
  id, source: "attachment", name: `file ${id}`, type: "image", brandId: "b1", projectId: null, taskNumber: 1, taskTitle: "Poster", version: null, at: "2026-12-01T00:00:00Z", sizeBytes: 10, href: null, preview: null, ...over,
});
const files = [
  file("1", { source: "final", name: "poster-final.png", projectId: "p1", at: "2026-12-03T00:00:00Z" }),
  file("2", { source: "version", brandId: "b2" }),
  file("3", { source: "link", type: "link", brandId: null, at: "2026-12-05T00:00:00Z" }),
  file("4", { source: "creative", taskNumber: null, taskTitle: "Diwali carousel" }),
];
const found = (f: Parameters<typeof filterFiles>[1]) => filterFiles(files, f).map((x) => x.id).join("");
const all = { search: "", brandId: "", projectId: "", source: "" } as const;
assert.equal(found(all), "3124", "newest first");
assert.equal(found({ ...all, source: "final" }), "1");
assert.equal(found({ ...all, brandId: "b2" }), "32", "a brand's files, and those of no particular brand");
assert.equal(found({ ...all, projectId: "p1" }), "1");
assert.equal(found({ ...all, search: "FINAL" }), "1");
assert.equal(found({ ...all, search: "diwali" }), "4", "searches the task or creative it belongs to");
assert.equal(found({ ...all, search: "t-1" }), "312");

// ---- adding a version ----
const one = { ticketId: uuid, note: "first cut", files: [{ path: "org/x/a.png", name: "a.png" }], send: true };
assert.equal(addVersionSchema.safeParse(one).success, true);
assert.equal(addVersionSchema.safeParse({ ...one, files: [] }).error?.issues[0]?.message, "Add at least one file.");
assert.equal(addVersionSchema.safeParse({ ...one, files: Array.from({ length: VERSION_FILES_MAX + 1 }, () => one.files[0]) }).success, false);
assert.equal(addVersionSchema.safeParse({ ...one, note: "x".repeat(1001) }).success, false);

// ---- videos on tasks ----
validateUploadRequest({ kind: "ticket-video", contentType: "video/mp4", size: 150 * 1024 * 1024 });
assert.throws(() => validateUploadRequest({ kind: "ticket-video", contentType: "video/mp4", size: 201 * 1024 * 1024 }));
assert.throws(() => validateUploadRequest({ kind: "ticket-file", contentType: "video/mp4", size: 1000 }));
assert.equal(parseObjectKey(buildObjectKey({ orgId: uuid, brandId: null, kind: "ticket-video", contentType: "video/mp4" }))?.kind, "ticket-video");

console.log("version rules OK");
