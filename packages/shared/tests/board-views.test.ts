import assert from "node:assert/strict";
import { BOARD_FILTERS_EMPTY, BOARD_VIEW_DEFAULT, boardViewIdSchema, boardViewSaveSchema, readBoardView, sameBoardView, type BoardViewSettings } from "../src";

const settings: BoardViewSettings = {
  layout: "list",
  filters: { ...BOARD_FILTERS_EMPTY, search: "banner", assigneeIds: ["7f80f598-2f65-43ab-babd-7b62bc7912fa"], priorities: ["high", "highest"], range: "7", dateField: "due" },
  group: "project",
  sorts: ["due", "priority"],
  teamId: "",
};

// what was saved comes back the same
assert.deepEqual(readBoardView(JSON.parse(JSON.stringify(settings))), settings);
assert.ok(sameBoardView(settings, readBoardView(settings)));
assert.ok(!sameBoardView(settings, { ...settings, group: "none" }));

// old or odd values are dropped, never an error
for (const junk of [null, undefined, 5, "x", [], {}]) assert.deepEqual(readBoardView(junk), BOARD_VIEW_DEFAULT, String(junk));
const odd = readBoardView({ layout: "gantt", group: "mood", sorts: ["due", "nonsense", "due", "title", "created", "oldest"], filters: { priorities: ["high", "boiling"], statuses: "done", range: "90", from: "yesterday", search: 9 }, teamId: 4 });
assert.equal(odd.layout, "board");
assert.equal(odd.group, "none");
assert.deepEqual(odd.sorts, ["due", "title", "created"], "no repeats, three at most");
assert.deepEqual(odd.filters.priorities, ["high"]);
assert.deepEqual(odd.filters.statuses, []);
assert.equal(odd.filters.range, "all");
assert.equal(odd.filters.from, "");
assert.equal(odd.filters.search, "");
assert.equal(odd.teamId, "");
// "nothing filtered" must still read as nothing filtered (the screen compares the two as text)
assert.equal(JSON.stringify(readBoardView({}).filters), JSON.stringify(BOARD_FILTERS_EMPTY));

// what the browser may send
assert.ok(boardViewSaveSchema.safeParse({ name: "My urgent work", settings }).success);
assert.equal(boardViewSaveSchema.parse({ name: "  Mine  ", settings }).name, "Mine");
assert.ok(!boardViewSaveSchema.safeParse({ name: "   ", settings }).success);
assert.ok(!boardViewSaveSchema.safeParse({ name: "x".repeat(41), settings }).success);
assert.ok(!boardViewSaveSchema.safeParse({ name: "Mine", settings, orgId: "x" }).success, "the workspace never comes from the browser");
assert.ok(!boardViewSaveSchema.safeParse({ name: "Mine", settings: { ...settings, layout: "gantt" } }).success);
assert.ok(!boardViewSaveSchema.safeParse({ name: "Mine", settings: { ...settings, filters: { ...settings.filters, search: "x".repeat(201) } } }).success);
assert.ok(!boardViewSaveSchema.safeParse({ name: "Mine", settings: { ...settings, filters: { ...settings.filters, assigneeIds: Array(101).fill("none") } } }).success);
assert.ok(!boardViewIdSchema.safeParse({ viewId: "1" }).success);

console.log("board views: all checks passed");
