/**
 * Queues an earlier version scheduled and nothing runs any more. Their schedules stay in the database and keep adding
 * jobs that are never picked up, so the worker removes them when it starts. Deleting a queue also deletes its schedule
 * and its waiting jobs; a queue that is already gone is left alone.
 */
export const RETIRED_QUEUES = ["social.token_refresh", "meta.token_health"] as const;

export async function removeRetiredQueues(
  boss: { deleteQueue(name: string): Promise<void> },
  log: { error(message: string, detail?: Record<string, unknown>): void },
): Promise<void> {
  for (const queue of RETIRED_QUEUES) {
    try {
      await boss.deleteQueue(queue);
    } catch (e) {
      // tidying up: a failure is reported, and publishing and the rest still start
      log.error("could not remove a retired queue", { queue, error: e instanceof Error ? e.message : String(e) });
    }
  }
}
