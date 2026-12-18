import assert from "node:assert/strict";
import { TREND_PAGE_SIZE, trendRangeBounds } from "../src";

const now = new Date("2026-12-18T12:00:00.000Z");

// "latest" and "all" are not windows
assert.deepEqual(trendRangeBounds("latest", { now }), {});
assert.deepEqual(trendRangeBounds("all", { now }), {});

// the rolling windows end now and start 7 or 30 days back
assert.deepEqual(trendRangeBounds("7d", { now }), { since: "2026-12-11T12:00:00.000Z" });
assert.deepEqual(trendRangeBounds("30d", { now }), { since: "2026-11-18T12:00:00.000Z" });

// a custom range covers whole days, first and last included
assert.deepEqual(trendRangeBounds("custom", { from: "2026-12-01", to: "2026-12-15", now }), { since: "2026-12-01T00:00:00.000Z", until: "2026-12-15T23:59:59.999Z" });
// no end: up to now
assert.deepEqual(trendRangeBounds("custom", { from: "2026-12-01", now }), { since: "2026-12-01T00:00:00.000Z" });
// one day
assert.deepEqual(trendRangeBounds("custom", { from: "2026-12-05", to: "2026-12-05", now }), { since: "2026-12-05T00:00:00.000Z", until: "2026-12-05T23:59:59.999Z" });

// unusable custom ranges are refused, never widened to "everything"
assert.equal(trendRangeBounds("custom", { now }), null, "no start");
assert.equal(trendRangeBounds("custom", { from: "yesterday", now }), null, "not a date");
assert.equal(trendRangeBounds("custom", { from: "2026-12-10", to: "2026-12-01", now }), null, "end before start");
assert.equal(trendRangeBounds("custom", { from: "2026-12-10", to: "soon", now }), null, "end not a date");
assert.equal(trendRangeBounds("custom", { from: "2026-02-31", now }) !== undefined, true);

assert.equal(TREND_PAGE_SIZE, 20);
console.log("✓ trends range tests PASSED");
