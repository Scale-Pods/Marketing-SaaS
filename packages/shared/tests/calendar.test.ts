import assert from "node:assert/strict";
import { gridRange, isDayKey, localDayKey, monthGrid, parseMonthKey, postMoment, shiftMonth, suggestedTime } from "../src";

// the month in the address bar: anything odd falls back, never a broken page
assert.equal(parseMonthKey("2026-12", "2026-01"), "2026-12");
for (const bad of [undefined, "", "2026-13", "2026-00", "26-12", "2026-12-01", "abcd-ef"]) assert.equal(parseMonthKey(bad, "2026-01"), "2026-01", String(bad));

assert.equal(shiftMonth("2026-12", 1), "2027-01");
assert.equal(shiftMonth("2027-01", -1), "2026-12");

// six weeks, Sunday first, with the neighbouring months filling the edges
const december = monthGrid("2026-12");
assert.equal(december.length, 42);
assert.deepEqual(december[0], { key: "2026-11-29", day: 29, inMonth: false });
assert.deepEqual(december[2], { key: "2026-12-01", day: 1, inMonth: true });
assert.equal(december[41]!.key, "2027-01-09");
assert.equal(december.filter((d) => d.inMonth).length, 31);
assert.equal(monthGrid("2028-02").filter((d) => d.inMonth).length, 29, "leap year");

// what the server has to load covers the grid in any time zone
const range = gridRange("2026-12");
assert.equal(range.from, "2026-11-28T00:00:00.000Z");
assert.equal(range.to, "2027-01-11T00:00:00.000Z");

assert.equal(isDayKey("2026-12-31"), true);
for (const bad of ["2026-02-30", "2026-13-01", "2026-1-1", "x", ""]) assert.equal(isDayKey(bad), false, bad);

// where a post sits: published when it went out, scheduled when it will; no date, no place
const times = { scheduledFor: "2026-12-10T08:00:00Z", publishedAt: "2026-12-11T09:00:00Z", createdAt: "2026-12-01T00:00:00Z" };
assert.equal(postMoment({ status: "published", ...times }), times.publishedAt);
assert.equal(postMoment({ status: "published", ...times, publishedAt: null }), times.scheduledFor);
assert.equal(postMoment({ status: "scheduled", ...times, publishedAt: null }), times.scheduledFor);
assert.equal(postMoment({ status: "publishing", ...times, publishedAt: null }), times.scheduledFor);
assert.equal(postMoment({ status: "failed", ...times, publishedAt: null }), times.scheduledFor);
assert.equal(postMoment({ status: "failed", ...times, publishedAt: null, scheduledFor: null }), times.createdAt, "a failure is never lost");
assert.equal(postMoment({ status: "draft", ...times, publishedAt: null, scheduledFor: null }), null);
assert.equal(postMoment({ status: "canceled", ...times, publishedAt: null }), null);

// the time offered when someone adds a post from a day (times here are the machine's local time, like the browser's)
const now = new Date(2026, 11, 25, 14, 7);
assert.deepEqual(suggestedTime("2026-12-28", now), new Date(2026, 11, 28, 10, 0), "a later day: ten in the morning");
assert.deepEqual(suggestedTime("2026-12-25", now), new Date(2026, 11, 25, 14, 30), "today: the next quarter hour, a little ahead");
assert.deepEqual(suggestedTime("2026-12-25", new Date(2026, 11, 25, 7, 0)), new Date(2026, 11, 25, 10, 0), "early today: still ten");
assert.equal(suggestedTime("2026-12-24", now), null, "a day that has passed");
assert.equal(suggestedTime("2026-12-25", new Date(2026, 11, 25, 23, 50)), null, "no time left today");
assert.equal(localDayKey(new Date(2026, 0, 5, 23, 59)), "2026-01-05");

console.log("✓ calendar tests passed");
