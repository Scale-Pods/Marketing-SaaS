import assert from "node:assert/strict";
import { assessHealth, healthSummary, JOB_KIND_LABELS, type HealthFacts } from "../src/health";
import { JOB_KIND_TO_QUEUE } from "../src/queues";

const now = new Date("2026-12-26T10:00:00Z");
const fine: HealthFacts = {
  now,
  workerSeenAt: "2026-12-26T09:59:30Z",
  waitingJobs: 0,
  publishingPaused: false,
  aiPaused: false,
  posts: { scheduled: 2, overdue: 0, failed: 0 },
  channels: { total: 2, broken: 0 },
  websites: { total: 0, broken: 0 },
  messages: { automations: 0, paused: 0, failed: 0 },
  ai: { credits: 100, trialEnded: false, failed: 0 },
  email: null,
};
const of = (over: Partial<HealthFacts>, key: string) => assessHealth({ ...fine, ...over }).find((c) => c.key === key);

assert.deepEqual(healthSummary(assessHealth(fine)), { state: "ok", text: "Everything is working." });
// nothing is said about things the workspace does not use
for (const key of ["websites", "messages", "email"]) assert.equal(of({}, key), undefined, key);

// a silent worker is a problem, and says so
assert.equal(of({ workerSeenAt: "2026-12-26T09:50:00Z" }, "background")!.state, "problem");
assert.equal(of({ workerSeenAt: "2026-12-26T09:56:00Z" }, "background")!.state, "ok");
assert.equal(of({ workerSeenAt: null }, "background")!.state, "attention");
assert.equal(of({ waitingJobs: 2 }, "background")!.state, "attention");

// publishing: paused is "off" even with failures; overdue is worse than failed
assert.equal(of({ publishingPaused: true, posts: { scheduled: 1, overdue: 3, failed: 1 } }, "publishing")!.state, "off");
assert.equal(of({ posts: { scheduled: 1, overdue: 1, failed: 1 } }, "publishing")!.state, "problem");
assert.equal(of({ posts: { scheduled: 1, overdue: 0, failed: 1 } }, "publishing")!.state, "attention");

assert.equal(of({ channels: { total: 2, broken: 1 } }, "channels")!.state, "problem");
assert.equal(of({ channels: { total: 0, broken: 0 } }, "channels")!.state, "attention");
assert.equal(of({ websites: { total: 1, broken: 1 } }, "websites")!.state, "problem");
assert.equal(of({ messages: { automations: 1, paused: 1, failed: 0 } }, "messages")!.state, "problem");
assert.equal(of({ messages: { automations: 1, paused: 0, failed: 2 } }, "messages")!.state, "attention");

assert.equal(of({ aiPaused: true, ai: { credits: 0, trialEnded: true, failed: 3 } }, "ai")!.state, "off");
assert.equal(of({ ai: { credits: 50, trialEnded: true, failed: 0 } }, "ai")!.state, "problem");
assert.equal(of({ ai: { credits: 0, trialEnded: false, failed: 0 } }, "ai")!.state, "problem");
assert.equal(of({ ai: { credits: 5, trialEnded: false, failed: 1 } }, "ai")!.state, "attention");

assert.equal(of({ email: { state: "skipped", detail: "Email is not set up on this server yet." } }, "email")!.state, "attention");
assert.equal(of({ email: { state: "sent", detail: null } }, "email")!.state, "ok");

assert.equal(healthSummary(assessHealth({ ...fine, channels: { total: 1, broken: 1 } })).state, "problem");
assert.equal(healthSummary(assessHealth({ ...fine, channels: { total: 0, broken: 0 } })).state, "attention");
// "off" is a choice, not a fault
assert.equal(healthSummary(assessHealth({ ...fine, aiPaused: true })).state, "ok");

// every job a screen can start has a name here
for (const kind of Object.keys(JOB_KIND_TO_QUEUE)) if (kind !== "dummy") assert.ok(JOB_KIND_LABELS[kind], kind);

console.log("health checks: ok");
