import assert from "node:assert/strict";
import { DEFAULT_TASK_RULES, OVERDUE_REPEATS, taskRulesSchema, ticketActivityText } from "../src";

assert.deepEqual(taskRulesSchema.parse(DEFAULT_TASK_RULES), DEFAULT_TASK_RULES);
assert.equal(DEFAULT_TASK_RULES.overdueOn || DEFAULT_TASK_RULES.sendbackOn, false, "nothing runs until someone turns it on");
for (const overdueRepeatDays of OVERDUE_REPEATS) assert.ok(taskRulesSchema.safeParse({ ...DEFAULT_TASK_RULES, overdueRepeatDays }).success);
assert.ok(!taskRulesSchema.safeParse({ ...DEFAULT_TASK_RULES, overdueRepeatDays: 2 }).success);
assert.ok(!taskRulesSchema.safeParse({ ...DEFAULT_TASK_RULES, sendbackDueDays: 31 }).success);
assert.ok(!taskRulesSchema.safeParse({ ...DEFAULT_TASK_RULES, orgId: "x" }).success, "the workspace never comes from the browser");

// the task history says when a rule did something
const name = () => "Asha";
assert.equal(ticketActivityText({ action: "rule", detail: { made: 7 } }, name), "added the subtask T-7 (task rule)");
assert.equal(ticketActivityText({ action: "rule", detail: { closed: true } }, name), "marked it done with its main task (task rule)");
console.log("task rules: all checks passed");
