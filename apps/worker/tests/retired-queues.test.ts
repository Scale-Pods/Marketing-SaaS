import assert from "node:assert/strict";
import { JOB_QUEUES, QUEUE_NAMES } from "@growth-os/shared";
import { RETIRED_QUEUES, removeRetiredQueues } from "../src/retired-queues";

// Deleting a queue deletes its jobs: a name still in use must never be on this list.
const live = new Set<string>([...Object.values(QUEUE_NAMES), ...JOB_QUEUES]);
for (const name of RETIRED_QUEUES) assert.ok(!live.has(name), `${name} is still in use`);

async function main() {
  const removed: string[] = [];
  const failed: string[] = [];
  const log = { error: (_message: string, detail?: Record<string, unknown>) => void failed.push(String(detail?.queue)) };

  await removeRetiredQueues({ deleteQueue: async (name) => void removed.push(name) }, log);
  assert.deepEqual(removed, ["social.token_refresh", "meta.token_health"]);
  assert.deepEqual(failed, []);

  // one that cannot be removed is reported, and neither stops the others nor the worker
  removed.length = 0;
  await removeRetiredQueues(
    {
      deleteQueue: async (name) => {
        if (name === "social.token_refresh") throw new Error("locked");
        removed.push(name);
      },
    },
    log,
  );
  assert.deepEqual(removed, ["meta.token_health"]);
  assert.deepEqual(failed, ["social.token_refresh"]);
  console.log("retired queues: all checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
