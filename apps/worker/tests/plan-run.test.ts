import assert from "node:assert/strict";
import { POST_STEPS, REPEAT_STEPS, planRunner } from "../src/plan-run";

const lines: string[] = [];
const log = { info() {}, warn: (m: string) => lines.push(m), error: (m: string) => lines.push(m) };
const sent: [string, string][] = [];
const asked: { jobId?: string }[] = [];
const runner = (answer: () => Promise<{ kind: string; job_id: string }[]>, send = async (q: string, id: string) => void sent.push([q, id])) => planRunner({ steps: POST_STEPS, next: (a) => (asked.push(a), answer()), send, log });

async function main() {
  // every step goes to the queue its kind belongs to
  const r = runner(async () => [{ kind: "studio.brief", job_id: "a" }, { kind: "studio.generate", job_id: "b" }, { kind: "carousel.render", job_id: "c" }, { kind: "video.motion", job_id: "d" }]);
  await r.after("ai.text", "done-1");
  assert.deepEqual(sent, [["ai.text", "a"], ["ai.image", "b"], ["render.carousel", "c"], ["render.video", "d"]]);
  assert.deepEqual(asked, [{ jobId: "done-1" }]);

  // other queues never ask; the minute tick asks about every run
  await r.after("trends.scan", "x");
  assert.equal(asked.length, 1);
  await r.tick();
  assert.deepEqual(asked[1], {});

  // one that cannot be queued does not stop the rest, and nothing is thrown at the job that just finished
  sent.length = 0;
  await runner(async () => [{ kind: "studio.brief", job_id: "a" }, { kind: "nonsense", job_id: "n" }, { kind: "studio.brief", job_id: "b" }], async (q, id) => {
    if (id === "a") throw new Error("queue down");
    sent.push([q, id]);
  }).tick();
  assert.deepEqual(sent, [["ai.text", "b"]]);
  await runner(async () => { throw new Error("database down"); }).after("ai.image", "x");
  assert.deepEqual(lines, ["a plan step was not queued, it is tried again later", "a plan step has no queue", "could not move the plans on"]);

  // a plan that makes itself moves on after its trend scan and after the plan is written, not after a picture
  asked.length = 0;
  const again = planRunner({ steps: REPEAT_STEPS, next: async (a) => (asked.push(a), []), send: async () => {}, log });
  for (const q of ["trends.scan", "ai.text", "ai.image"]) await again.after(q, q);
  assert.deepEqual(asked, [{ jobId: "trends.scan" }, { jobId: "ai.text" }]);
  console.log("plan runner: ok");
}
void main();
