import assert from "node:assert/strict";
import { BOARD_FILTERS_EMPTY, createTicketSchema, filterTickets, projectProgress, projectSchema, ticketChangesSchema, type BoardTicket } from "../src";

const uuid = "11111111-1111-4111-8111-111111111111";
const ticket = (over: Partial<BoardTicket>): BoardTicket => ({
  id: uuid, number: 1, title: "t", description: "", type: "task", priority: "medium", status: "backlog", position: 1, brandId: null, reporterId: null,
  assigneeId: null, reviewerId: null, startDate: null, dueDate: null, acceptedAt: null, deliveredAt: null, contentItemId: null, rejectionNote: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  projectId: null, format: null, size: null, source: null, parentId: null, estimateMinutes: null, loggedMinutes: 0, progress: 0, ...over,
});

// ---- progress: done out of all; late means past its date and not done ----
const today = "2026-12-27";
assert.deepEqual(projectProgress([], today), { total: 0, done: 0, overdue: 0, inReview: 0, percent: 0, estimateMinutes: 0, loggedMinutes: 0 });
assert.deepEqual(
  projectProgress([ticket({ id: "a", status: "done", dueDate: "2026-12-01" }), ticket({ id: "b", status: "in_review", dueDate: "2026-12-26" }), ticket({ id: "c", dueDate: "2026-12-27" })], today),
  { total: 3, done: 1, overdue: 1, inReview: 1, percent: 33, estimateMinutes: 0, loggedMinutes: 0 },
);
assert.equal(projectProgress([ticket({ status: "done" })], today).percent, 100);

// ---- the project filter on the board ----
const list = [ticket({ id: "a", projectId: uuid }), ticket({ id: "b" })];
assert.deepEqual(filterTickets(list, { ...BOARD_FILTERS_EMPTY, projectIds: [uuid] }, new Date()).map((t) => t.id), ["a"]);
assert.deepEqual(filterTickets(list, { ...BOARD_FILTERS_EMPTY, projectIds: ["none"] }, new Date()).map((t) => t.id), ["b"]);
assert.equal(filterTickets(list, BOARD_FILTERS_EMPTY, new Date()).length, 2);

// ---- what a task may carry ----
const base = { title: "t", description: "", type: "task", priority: "medium", dueDate: null, brandId: null, status: "backlog", assigneeId: null, reviewerId: null };
assert.ok(createTicketSchema.safeParse(base).success, "a task without the brief is as before");
assert.ok(createTicketSchema.safeParse({ ...base, projectId: uuid, format: "Carousel", size: "1080x1350", source: "whatsapp", links: ["https://example.com/a"] }).success);
assert.ok(!createTicketSchema.safeParse({ ...base, source: "pigeon" }).success);
assert.ok(!createTicketSchema.safeParse({ ...base, links: ["http://example.com"] }).success, "links are https");
assert.ok(!createTicketSchema.safeParse({ ...base, links: Array(6).fill("https://example.com") }).success);
assert.ok(ticketChangesSchema.safeParse({ projectId: null }).success);
assert.ok(ticketChangesSchema.safeParse({ source: null, format: "Story" }).success);

// ---- a project ----
const project = { id: null, brandId: uuid, name: "Diwali", brief: "", goals: "", status: "active", leadId: null, teamId: null, startDate: null, dueDate: null };
assert.ok(projectSchema.safeParse(project).success);
assert.ok(!projectSchema.safeParse({ ...project, name: " " }).success);
assert.ok(!projectSchema.safeParse({ ...project, brandId: null }).success);
assert.ok(!projectSchema.safeParse({ ...project, startDate: "2027-02-01", dueDate: "2027-01-01" }).success);

console.log("projects: ok");
