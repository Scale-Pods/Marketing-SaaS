import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JOB_QUEUES, QUEUE_NAMES } from "@growth-os/shared";
import { FLOW_CHECK_SECONDS, POLL_SECONDS, workOptions } from "../src/polling";

// Database polling costs egress even when there is nothing to do. No database is used here.

const source = readFileSync(join(__dirname, "..", "src", "index.ts"), "utf8");

// Every boss.work call, as written: boss.work<...>(QUEUE, workOptions(QUEUE), handler)
const calls = [...source.matchAll(/boss\.work(?:<[^>]*>)?\(\s*([A-Za-z_.]+)\s*,\s*([^\n]*)/g)].map((m) => ({ queue: m[1]!, rest: m[2]! }));

// 1. No poller is left on pg-boss's 2-second default.
assert.ok(calls.length >= 15, `expected the worker's boss.work calls, found ${calls.length}`);
for (const c of calls) assert.ok(c.rest.startsWith(`workOptions(${c.queue})`), `boss.work(${c.queue}) must pass workOptions(${c.queue})`);

// 2. Someone waiting gets a quick pickup; background work is checked rarely.
for (const q of [...JOB_QUEUES.filter((x) => x !== QUEUE_NAMES.SYSTEM_DUMMY), QUEUE_NAMES.PUBLISH_SCHEDULER, QUEUE_NAMES.PUBLISH_POST]) {
  assert.equal(workOptions(q).pollingIntervalSeconds, POLL_SECONDS.waiting, q);
}
for (const q of [QUEUE_NAMES.SYSTEM_RESCUE, QUEUE_NAMES.ANALYTICS_SCHEDULER, QUEUE_NAMES.ALERTS_DIGEST, QUEUE_NAMES.NOTIFY_SEND]) {
  assert.equal(workOptions(q).pollingIntervalSeconds, POLL_SECONDS.background, q);
}

// 3. The idle rate stays low: every poller of every consumed queue, added up.
const consumed = new Set<string>([
  ...JOB_QUEUES,
  ...calls.filter((c) => c.queue.startsWith("QUEUE_NAMES.")).map((c) => QUEUE_NAMES[c.queue.split(".")[1] as keyof typeof QUEUE_NAMES]),
]);
const checksPerSecond = [...consumed].reduce((sum, q) => sum + workOptions(q).localConcurrency / workOptions(q).pollingIntervalSeconds, 0);
assert.ok(checksPerSecond < 6, `idle worker makes ${checksPerSecond.toFixed(1)} checks a second (limit 6)`);

// 4. The queue re-read for unused job dependencies is rare, and the worker actually uses the setting.
assert.ok(FLOW_CHECK_SECONDS >= 300);
assert.match(source, /flowIntervalSeconds: FLOW_CHECK_SECONDS/);

console.info(`✓ polling tests PASSED (${checksPerSecond.toFixed(1)} idle checks a second)`);
