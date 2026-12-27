import assert from "node:assert/strict";
import {
  OVERLOAD_LATE, WEEK_HOURS, addDays, addMonths, createTicketSchema, daysFrom, deadlineBuckets, monthWeeks, movedDates, taskSpan, teamLoad, ticketChangesSchema,
  timeBar, workLeft, type BoardTicket,
} from "../src";

const uuid = "11111111-1111-4111-8111-111111111111";
const today = "2026-12-28";
const task = (id: string, over: Partial<BoardTicket> = {}): BoardTicket => ({
  id, number: Number(id) || 1, title: `task ${id}`, description: "", type: "task", priority: "medium", status: "backlog", position: 1, brandId: null,
  reporterId: null, assigneeId: null, reviewerId: null, startDate: null, dueDate: null, acceptedAt: null, deliveredAt: null, contentItemId: null, rejectionNote: null,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", projectId: null, format: null, size: null, source: null, parentId: null,
  estimateMinutes: null, loggedMinutes: 0, progress: 0, ...over,
});

// ---- days and months ----
assert.equal(addDays("2026-12-31", 1), "2027-01-01");
assert.equal(addDays("2027-03-01", -1), "2027-02-28");
assert.equal(daysFrom("2026-12-28", "2027-01-04"), 7);
assert.equal(daysFrom("2027-01-04", "2026-12-28"), -7);
assert.equal(addMonths("2026-12", 1), "2027-01");
assert.equal(addMonths("2027-01", -1), "2026-12");
{
  // December 2026 starts on a Tuesday, so the first week begins on Monday 30 November.
  const weeks = monthWeeks("2026-12");
  assert.equal(weeks.length, 5);
  assert.ok(weeks.every((w) => w.length === 7));
  assert.equal(weeks[0]![0], "2026-11-30");
  assert.equal(weeks[4]![6], "2027-01-03");
  // February 2027 starts on a Monday and fills four weeks exactly.
  assert.equal(monthWeeks("2027-02").length, 4);
}

// ---- the days a task covers ----
assert.equal(taskSpan(task("1")), null);
assert.deepEqual(taskSpan(task("1", { dueDate: "2026-12-30" })), { from: "2026-12-30", to: "2026-12-30" });
assert.deepEqual(taskSpan(task("1", { startDate: "2026-12-29" })), { from: "2026-12-29", to: "2026-12-29" });
assert.deepEqual(taskSpan(task("1", { startDate: "2026-12-29", dueDate: "2027-01-02" })), { from: "2026-12-29", to: "2027-01-02" });

// moving the due date keeps how long it takes
assert.deepEqual(movedDates(task("1", { dueDate: "2026-12-30" }), "2027-01-05"), { dueDate: "2027-01-05" });
assert.deepEqual(movedDates(task("1", { startDate: "2026-12-28", dueDate: "2026-12-30" }), "2026-12-20"), { startDate: "2026-12-18", dueDate: "2026-12-20" });
assert.deepEqual(movedDates(task("1", { startDate: "2026-12-28" }), "2027-01-05"), { dueDate: "2027-01-05" });
// a start after the new day moves back to it
assert.deepEqual(movedDates(task("1", { startDate: "2026-12-28" }), "2026-12-20"), { startDate: "2026-12-20", dueDate: "2026-12-20" });

// ---- where a bar sits on a timeline ----
assert.deepEqual(timeBar({ from: "2026-12-30", to: "2027-01-01" }, "2026-12-28", 14), { left: 2, width: 3, cutStart: false, cutEnd: false });
assert.deepEqual(timeBar({ from: "2026-12-20", to: "2026-12-29" }, "2026-12-28", 14), { left: 0, width: 2, cutStart: true, cutEnd: false });
assert.deepEqual(timeBar({ from: "2027-01-09", to: "2027-02-01" }, "2026-12-28", 14), { left: 12, width: 2, cutStart: false, cutEnd: true });
assert.equal(timeBar({ from: "2026-12-01", to: "2026-12-27" }, "2026-12-28", 14), "before");
assert.equal(timeBar({ from: "2027-01-11", to: "2027-01-12" }, "2026-12-28", 14), "after");

// ---- what is due when: each open task falls in one place at most ----
{
  const b = deadlineBuckets([
    task("1", { dueDate: "2026-12-27" }), task("2", { dueDate: today }), task("3", { dueDate: "2026-12-29" }), task("4", { dueDate: "2027-01-03" }),
    task("5", { dueDate: "2027-01-04" }), task("6", { dueDate: "2027-01-26" }), task("7", { dueDate: "2027-01-27" }), task("8"),
    task("9", { dueDate: "2026-12-01", status: "done" }), task("10", { dueDate: "2026-12-01" }),
  ], today);
  const ids = (list: BoardTicket[]) => list.map((t) => t.id);
  assert.deepEqual(ids(b.late), ["10", "1"], "oldest first");
  assert.deepEqual(ids(b.today), ["2"]);
  assert.deepEqual(ids(b.week), ["3", "4"]);
  assert.deepEqual(ids(b.month), ["5", "6"]);
}

// ---- hours left ----
{
  const left = workLeft([
    task("1", { estimateMinutes: 600, loggedMinutes: 60 }), // its subtasks carry estimates, so its own is not counted twice
    task("2", { parentId: "1", estimateMinutes: 120, loggedMinutes: 30 }),
    task("3", { parentId: "1", estimateMinutes: 60, loggedMinutes: 90 }),
    task("4", { estimateMinutes: 120, status: "done" }),
    task("5", { estimateMinutes: 45 }), // its subtask has none, so its own stands
    task("6", { parentId: "5" }),
  ]);
  assert.deepEqual(["1", "2", "3", "4", "5", "6"].map((id) => left.get(id) ?? 0), [0, 90, 0, 0, 45, 0]);
  // a finished subtask still shows that the parent was broken down
  assert.equal(workLeft([task("1", { estimateMinutes: 600 }), task("2", { parentId: "1", estimateMinutes: 60, status: "done" })]).get("1") ?? 0, 0);
}

// ---- who is carrying what ----
{
  const day = (iso: string) => iso.slice(0, 10);
  const tickets = [
    task("1", { assigneeId: "a", dueDate: "2026-12-20", estimateMinutes: 60 }),
    task("2", { assigneeId: "a", dueDate: today, estimateMinutes: WEEK_HOURS * 60 }),
    task("3", { assigneeId: "a", dueDate: "2027-02-01", estimateMinutes: 600 }),
    task("4", { assigneeId: "a", status: "done", dueDate: "2026-12-25", acceptedAt: "2026-12-24T10:00:00Z" }),
    task("5", { assigneeId: "a", status: "done", dueDate: "2026-12-20", acceptedAt: "2026-12-22T10:00:00Z" }),
    task("6", { assigneeId: "a", status: "done", acceptedAt: "2026-12-23T10:00:00Z" }), // no due date: done, but neither on time nor late
    task("7", { assigneeId: "a", status: "done", dueDate: "2026-09-01", acceptedAt: "2026-09-01T10:00:00Z" }), // before the period
    task("8", { dueDate: "2026-12-01" }),
  ];
  const time = [{ userId: "a", minutes: 45, day: today }, { userId: "a", minutes: 30, day: "2026-12-22" }, { userId: "a", minutes: 99, day: "2026-12-21" }, { userId: "gone", minutes: 5, day: today }];
  const { people, unassigned } = teamLoad(tickets, time, ["a", "b"], today, 7, day);
  const [a, b] = people;
  assert.deepEqual(a, { userId: "a", open: 3, late: 1, today: 1, week: 1, leftMinutes: 3060, weekMinutes: 2460, loggedMinutes: 75, done: 3, dated: 2, onTime: 1, overloaded: `${WEEK_HOURS}h+ of work due within 7 days` });
  assert.deepEqual(b, { userId: "b", open: 0, late: 0, today: 0, week: 0, leftMinutes: 0, weekMinutes: 0, loggedMinutes: 0, done: 0, dated: 0, onTime: 0, overloaded: null });
  assert.equal(unassigned.open, 1);
  assert.equal(unassigned.late, 1);

  const late = Array.from({ length: OVERLOAD_LATE }, (_, i) => task(String(i + 20), { assigneeId: "b", dueDate: "2026-12-01" }));
  assert.equal(teamLoad(late, [], ["b"], today, 7, day).people[0]!.overloaded, `${OVERLOAD_LATE} tasks overdue`);
  // someone with open work who is not on the list given (their access changed) is still shown
  assert.deepEqual(teamLoad([task("1", { assigneeId: "left" })], [], ["b"], today, 7, day).people.map((p) => p.userId), ["b", "left"]);
}

// ---- what the server accepts ----
const base = { title: "x", description: "", type: "task", priority: "medium", status: "backlog", brandId: null, assigneeId: null, reviewerId: null, dueDate: "2026-12-30" };
assert.equal(createTicketSchema.safeParse(base).success, true, "a start date is optional");
assert.equal(createTicketSchema.safeParse({ ...base, startDate: "2026-12-30" }).success, true);
assert.equal(createTicketSchema.safeParse({ ...base, startDate: "2026-12-31" }).error?.issues[0]?.message, "The start date has to be on or before the due date.");
assert.equal(ticketChangesSchema.safeParse({ startDate: null }).success, true);
assert.equal(ticketChangesSchema.safeParse({ startDate: "soon" }).success, false);
assert.equal(createTicketSchema.safeParse({ ...base, parentId: uuid, startDate: null }).success, true);

console.log("planning rules OK");
