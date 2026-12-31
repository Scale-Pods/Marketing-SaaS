import { test } from "node:test";
import assert from "node:assert/strict";
import { firstStartProblem, nextPlanStart, planEnd, planMadeOn, repeatPrice, suggestedFirstStart, suggestedLimit } from "../src/plan-repeat";

test("a week later, or the same day next month", () => {
  assert.equal(nextPlanStart("week", "2027-01-04", 1), "2027-01-11");
  assert.equal(nextPlanStart("week", "2026-12-28", 1), "2027-01-04");
  assert.equal(nextPlanStart("month", "2027-01-15", 15), "2027-02-15");
  assert.equal(nextPlanStart("month", "2026-12-01", 1), "2027-01-01");
});

test("the 31st falls on the last day of a shorter month and comes back after it", () => {
  assert.equal(nextPlanStart("month", "2027-01-31", 31), "2027-02-28");
  assert.equal(nextPlanStart("month", "2027-02-28", 31), "2027-03-31");
  assert.equal(nextPlanStart("month", "2028-01-30", 30), "2028-02-29");
});

test("made three days before, or today when that is past", () => {
  assert.equal(planMadeOn("2027-01-11", "2027-01-01"), "2027-01-08");
  assert.equal(planMadeOn("2027-01-02", "2027-01-01"), "2027-01-01");
});

test("the first plan follows the one that runs now", () => {
  const today = "2026-12-31"; // a Thursday
  assert.equal(planEnd("2026-12-31", "week"), "2027-01-06");
  assert.equal(suggestedFirstStart("week", "2027-01-06", today), "2027-01-07");
  assert.equal(suggestedFirstStart("week", null, today), "2027-01-04");
  assert.equal(suggestedFirstStart("week", "2026-12-20", today), "2027-01-04");
  assert.equal(suggestedFirstStart("week", null, "2027-01-04"), "2027-01-11");
  assert.equal(suggestedFirstStart("week", null, "2027-01-03"), "2027-01-04");
  assert.equal(suggestedFirstStart("month", null, today), "2027-01-01");
  assert.equal(suggestedFirstStart("month", null, "2027-01-01"), "2027-02-01");
});

test("the first day is checked", () => {
  assert.match(firstStartProblem("", "2027-01-01")!, /Choose the day/);
  assert.match(firstStartProblem("2027-02-31", "2027-01-01")!, /Choose the day/);
  assert.match(firstStartProblem("2027-01-01", "2027-01-01")!, /tomorrow or later/);
  assert.match(firstStartProblem("2027-06-01", "2027-01-01")!, /within the next 60/);
  assert.equal(firstStartProblem("2027-01-02", "2027-01-01"), null);
});

test("the suggested limit covers a month of plans at the usual price, and the last at its most", () => {
  const p = repeatPrice({ about: 7, most: 18 }, 5);
  assert.deepEqual(p, { about: 12, most: 23 });
  assert.equal(suggestedLimit("week", p), 71);
  assert.equal(suggestedLimit("month", p), 23);
});
