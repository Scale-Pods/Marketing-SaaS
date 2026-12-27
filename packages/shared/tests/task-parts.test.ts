import assert from "node:assert/strict";
import {
  createTicketSchema, formatDuration, logTimeSchema, parseDuration, projectProgress, sortTickets, taskPercent, ticketChangesSchema, treeRows,
  type BoardTicket,
} from "../src";

const uuid = "11111111-1111-4111-8111-111111111111";
const task = (id: string, over: Partial<BoardTicket> = {}): BoardTicket => ({
  id, number: Number(id) || 1, title: `task ${id}`, description: "", type: "task", priority: "medium", status: "backlog", position: 1, brandId: null,
  reporterId: null, assigneeId: null, reviewerId: null, startDate: null, dueDate: null, acceptedAt: null, deliveredAt: null, contentItemId: null, rejectionNote: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  projectId: null, format: null, size: null, source: null, parentId: null, estimateMinutes: null, loggedMinutes: 0, progress: 0, ...over,
});

// ---- time, as people write it ----
for (const [text, minutes] of [["2", 120], ["1.5", 90], ["1h 30m", 90], ["1h30", 90], ["45m", 45], ["1.5h", 90], [" 3 H ", 180], ["90 min", 90], ["2 hours", 120]] as const) {
  assert.equal(parseDuration(text), minutes, text);
}
for (const text of ["", "abc", "0", "0m", "-1", "1:30", "h", "1h 90x"]) assert.equal(parseDuration(text), null, text);
assert.equal(formatDuration(0), "0m");
assert.equal(formatDuration(45), "45m");
assert.equal(formatDuration(120), "2h");
assert.equal(formatDuration(90), "1h 30m");

// ---- how far along ----
assert.equal(taskPercent(task("1", { progress: 40 }), []), 40);
assert.equal(taskPercent(task("1", { progress: 40, status: "done" }), []), 100);
assert.equal(taskPercent(task("1", { progress: 80 }), [task("2", { status: "done" }), task("3", { progress: 50 }), task("4")]), 50, "subtasks decide when there are any");
assert.equal(taskPercent(task("1", { status: "done" }), [task("2")]), 100, "an accepted task is finished");

// a project counts every task, and averages the top-level ones
const family = [task("1", { estimateMinutes: 60, loggedMinutes: 30 }), task("2", { parentId: "1", status: "done", estimateMinutes: 30 }), task("3", { parentId: "1" }), task("4", { progress: 30 })];
assert.deepEqual(projectProgress(family, "2026-12-27"), { total: 4, done: 1, overdue: 0, inReview: 0, percent: 40, estimateMinutes: 90, loggedMinutes: 30 });
// a subtask whose parent is not in the list counts on its own
assert.equal(projectProgress([task("9", { parentId: "gone", progress: 20 })], "2026-12-27").percent, 20);

// ---- sorting by more than one thing ----
const list = [
  task("1", { priority: "low", dueDate: "2026-12-30", title: "beta", assigneeId: "b", loggedMinutes: 5, createdAt: "2026-12-03T00:00:00Z", updatedAt: "2026-12-05T00:00:00Z" }),
  task("2", { priority: "highest", dueDate: null, title: "Alpha", assigneeId: null, progress: 50, createdAt: "2026-12-02T00:00:00Z", updatedAt: "2026-12-09T00:00:00Z" }),
  task("3", { priority: "low", dueDate: "2026-12-28", title: "gamma", assigneeId: "a", status: "done", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-07T00:00:00Z" }),
];
const name = (id: string | null) => (id === "a" ? "Asha" : id === "b" ? "Bilal" : null);
const order = (...sorts: Parameters<typeof sortTickets>[1]) => sortTickets(list, sorts, name).map((t) => t.id).join("");
assert.equal(order(), "123", "with nothing chosen, task number");
assert.equal(order("updated"), "231");
assert.equal(order("created"), "123");
assert.equal(order("oldest"), "321");
assert.equal(order("due"), "312", "no date goes last");
assert.equal(order("due_late"), "132", "no date goes last either way");
assert.equal(order("priority", "due"), "231", "the second choice breaks a tie in the first");
assert.equal(order("priority_low", "title"), "132");
assert.equal(order("title"), "213", "capitals do not matter");
assert.equal(order("assignee"), "312", "nobody goes last");
assert.equal(order("status"), "123");
assert.equal(order("progress"), "123", "least done first; finished last");
assert.equal(order("time"), "123");
assert.equal(list.map((t) => t.id).join(""), "123", "the list given is left as it was");

// ---- subtasks under their parent ----
const rows = treeRows([task("3", { parentId: "1" }), task("4"), task("1"), task("2", { parentId: "1" }), task("5", { parentId: "gone" })]);
assert.deepEqual(rows.map((r) => [r.ticket.id, r.depth]), [["4", 0], ["1", 0], ["3", 1], ["2", 1], ["5", 0]]);
assert.equal(rows.find((r) => r.ticket.id === "1")!.children, 2);

// ---- what the server accepts ----
const make = { title: "t", description: "", type: "task", priority: "medium", status: "backlog", brandId: null, assigneeId: null, reviewerId: null, dueDate: null };
assert.ok(createTicketSchema.safeParse({ ...make, parentId: uuid, estimateMinutes: 90 }).success);
assert.ok(!createTicketSchema.safeParse({ ...make, estimateMinutes: 0 }).success);
assert.ok(!createTicketSchema.safeParse({ ...make, progress: 10 }).success, "a new task has not started");
assert.ok(ticketChangesSchema.safeParse({ progress: 0 }).success);
assert.ok(ticketChangesSchema.safeParse({ parentId: null, estimateMinutes: null }).success);
assert.ok(!ticketChangesSchema.safeParse({ progress: 101 }).success);
assert.ok(!ticketChangesSchema.safeParse({ loggedMinutes: 10 }).success);
const log = { ticketId: uuid, minutes: 90, day: "2026-12-27", note: "" };
assert.ok(logTimeSchema.safeParse(log).success);
assert.ok(!logTimeSchema.safeParse({ ...log, minutes: 1441 }).success);
assert.ok(!logTimeSchema.safeParse({ ...log, day: "27-12-2026" }).success);

console.log("✓ task parts tests passed");
