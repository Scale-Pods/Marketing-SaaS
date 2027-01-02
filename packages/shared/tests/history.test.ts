import assert from "node:assert/strict";
import { agentFormats, agentsFor, createSkill } from "../src/create-chat";
import { NO_FILTER, filterHistory, historyGroup, type HistoryEntry } from "../src/history";

// noon, so the days are the same in every time zone the tests run in
const now = new Date(2027, 0, 20, 12);
const at = (month: number, day: number) => new Date(2027, month, day, 12).toISOString();
const rows: HistoryEntry[] = [
  { id: "today", title: "Bread on Sunday", at: at(0, 20) },
  { id: "week", title: "Coffee offer", at: at(0, 14) },
  { id: "month", title: "Rye is back", at: at(0, 2) },
  { id: "old", title: "Opening day", at: new Date(2026, 10, 1, 12).toISOString(), pinned: true },
];
const ids = (f: Partial<typeof NO_FILTER>) => filterHistory(rows, { ...NO_FILTER, ...f }, now).map((r) => r.id);

assert.deepEqual(ids({}), ["old", "today", "week", "month"], "pinned first, then the newest");
assert.deepEqual(ids({ oldestFirst: true }), ["old", "month", "week", "today"]);
assert.deepEqual(ids({ range: "today" }), ["today"]);
assert.deepEqual(ids({ range: "week" }), ["today", "week"], "seven days, today among them");
assert.deepEqual(ids({ range: "month" }), ["today", "week", "month"]);
assert.deepEqual(ids({ range: "custom", from: "2027-01-02", to: "2027-01-14" }), ["week", "month"], "both ends count");
assert.deepEqual(ids({ range: "custom", to: "2026-12-31" }), ["old"]);
assert.deepEqual(ids({ words: "  RYE " }), ["month"]);
assert.deepEqual([rows[0]!, rows[1]!, rows[3]!].map((r) => historyGroup(r, now)), ["Today", "14 Jan 2027", "Pinned"]);
assert.equal(historyGroup({ id: "y", title: "y", at: at(0, 19) }, now), "Yesterday");

// an agent offers only what the person may make
assert.deepEqual(agentFormats("post", ["picture", "slides", "video"]), ["picture", "slides"]);
assert.deepEqual(agentFormats("video", ["picture", "motion"]), ["motion"]);
assert.deepEqual(agentFormats("nonsense", ["picture"]), ["picture"], "an unknown agent is the post maker");
assert.deepEqual(agentsFor(["slides"]).map((a) => a.id), ["post", "carousel"]);
assert.equal(createSkill("offer")?.label, "Offer or sale");
assert.equal(createSkill("<script>"), undefined);

console.log("history and agents: ok");
