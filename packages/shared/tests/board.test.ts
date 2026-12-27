import assert from "node:assert/strict";
import {
  BOARD_FILTERS_EMPTY, TICKET_STATUSES, createTicketSchema, dueInfo, extractMentions, filterTickets, positionBetween, resolutionOf, splitMentions,
  ticketActivityText, ticketAttachmentSchema, ticketChangesSchema, ticketKey, type BoardTicket,
} from "../src";

assert.equal(ticketKey(12), "T-12");
assert.deepEqual(TICKET_STATUSES.map((s) => s.id), ["backlog", "not_started", "in_progress", "selected", "in_review", "on_hold", "done"]);

// ---- where a card lands ----
assert.equal(positionBetween(null, null), 1000);
assert.equal(positionBetween(1000, null), 2000);
assert.equal(positionBetween(null, 1000), 0);
assert.equal(positionBetween(1000, 2000), 1500);

// ---- due dates, counted in calendar days ----
const today = "2026-12-25";
assert.equal(dueInfo(null, today), null);
assert.deepEqual(dueInfo("2026-12-25", today), { days: 0, label: "Today", urgent: true, late: false });
assert.deepEqual(dueInfo("2026-12-26", today), { days: 1, label: "Tomorrow", urgent: true, late: false });
assert.deepEqual(dueInfo("2026-12-22", today), { days: -3, label: "3 days late", urgent: true, late: true });
assert.deepEqual(dueInfo("2027-01-05", today), { days: 11, label: "5 Jan", urgent: false, late: false });

assert.equal(resolutionOf({ status: "done", rejectionNote: null }), "Done");
assert.equal(resolutionOf({ status: "in_progress", rejectionNote: "bigger logo" }), "Sent back");
assert.equal(resolutionOf({ status: "in_progress", rejectionNote: null }), "Open");

// ---- filters ----
const one: BoardTicket = {
  id: "1", number: 1, title: "Design the launch poster", description: "for Diwali", type: "design", priority: "high", status: "in_progress",
  position: 1000, brandId: null, reporterId: "r", assigneeId: "me", reviewerId: null, startDate: null, dueDate: "2026-12-28", acceptedAt: null, deliveredAt: null, contentItemId: null, rejectionNote: null,
  createdAt: "2026-12-24T10:00:00.000Z", updatedAt: "2026-12-24T10:00:00.000Z",
  projectId: null, format: null, size: null, source: null, parentId: null, estimateMinutes: null, loggedMinutes: 0, progress: 0,
};
const two: BoardTicket = { ...one, id: "2", number: 2, title: "Write captions", description: "", type: "copy", priority: "low", assigneeId: null, reporterId: "me", dueDate: null, createdAt: "2026-11-01T10:00:00.000Z" };
const now = new Date("2026-12-25T12:00:00.000Z");
const ids = (f: Partial<typeof BOARD_FILTERS_EMPTY>) => filterTickets([one, two], { ...BOARD_FILTERS_EMPTY, ...f }, now).map((t) => t.id);
assert.deepEqual(ids({}), ["1", "2"]);
assert.deepEqual(ids({ search: "diwali" }), ["1"]);
assert.deepEqual(ids({ search: "t-2" }), ["2"]);
assert.deepEqual(ids({ assigneeIds: ["me"] }), ["1"]);
assert.deepEqual(ids({ assigneeIds: ["none"] }), ["2"]);
assert.deepEqual(ids({ assigneeIds: ["me", "none"] }), ["1", "2"], "several of one kind widen");
assert.deepEqual(ids({ reporterIds: ["me"] }), ["2"]);
assert.deepEqual(ids({ priorities: ["low"] }), ["2"]);
assert.deepEqual(ids({ priorities: ["low", "high"] }), ["1", "2"]);
assert.deepEqual(ids({ types: ["design"] }), ["1"]);
assert.deepEqual(ids({ statuses: ["done"] }), []);
assert.deepEqual(ids({ statuses: ["in_progress"], types: ["copy"] }), ["2"], "different kinds narrow");
assert.deepEqual(ids({ range: "7" }), ["1"]);
assert.deepEqual(ids({ range: "30", dateField: "due" }), ["1"], "a task with no due date is left out when filtering by due date");
assert.deepEqual(ids({ range: "custom", from: "2026-11-01", to: "2026-11-30" }), ["2"]);

// ---- mentions ----
const people = [{ userId: "a", name: "Priya" }, { userId: "b", name: "Priya Verma" }, { userId: "c", name: "Sam (Ops)" }];
assert.deepEqual(extractMentions("hi @Priya Verma and @Sam (Ops)!", people).sort(), ["b", "c"]);
assert.deepEqual(extractMentions("@Priya, look", people), ["a"]);
assert.deepEqual(extractMentions("mail@example.com", people), []);
assert.deepEqual(splitMentions("ask @Priya Verma now", people), [{ text: "ask ", mention: false }, { text: "@Priya Verma", mention: true }, { text: " now", mention: false }]);

// ---- history in words ----
const name = (id: string) => (id === "a" ? "Priya" : "someone");
assert.equal(ticketActivityText({ action: "moved", detail: { from: "backlog", to: "in_progress" } }, name), "moved it from Backlog to In Progress");
assert.equal(ticketActivityText({ action: "assigned", detail: { from: null, to: "a" } }, name), "gave it to Priya");
assert.equal(ticketActivityText({ action: "assigned", detail: { from: "a", to: null } }, name), "took it off Priya");
assert.equal(ticketActivityText({ action: "sent_back", detail: { note: "bigger" } }, name), "sent it back: “bigger”");

// ---- what may be asked for ----
const make = { title: "  Poster ", description: "", type: "design", priority: "medium", status: "backlog", brandId: null, assigneeId: null, reviewerId: null, dueDate: null };
assert.equal(createTicketSchema.parse(make).title, "Poster");
assert.ok(!createTicketSchema.safeParse({ ...make, status: "done" }).success);
assert.ok(!createTicketSchema.safeParse({ ...make, title: "  " }).success);
assert.ok(!createTicketSchema.safeParse({ ...make, dueDate: "05/01/2027" }).success);
assert.ok(ticketChangesSchema.safeParse({ dueDate: null }).success);
assert.ok(!ticketChangesSchema.safeParse({ status: "done" }).success, "the column is changed by moving");
assert.ok(!ticketChangesSchema.safeParse({}).success);
const file = { ticketId: "11111111-1111-4111-8111-111111111111", name: "Brief" };
assert.ok(ticketAttachmentSchema.safeParse({ ...file, link: "https://docs.example.com/a" }).success);
assert.ok(ticketAttachmentSchema.safeParse({ ...file, path: "org/x/brand/y/ticket-file/z.pdf" }).success);
assert.ok(!ticketAttachmentSchema.safeParse(file).success);
assert.ok(!ticketAttachmentSchema.safeParse({ ...file, link: "javascript:alert(1)" }).success);

console.log("✓ board tests passed");
