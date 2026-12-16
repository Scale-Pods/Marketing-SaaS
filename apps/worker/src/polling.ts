import { JOB_QUEUES, QUEUE_NAMES } from "@growth-os/shared";

/**
 * How often the worker asks the database for new jobs.
 *
 * Every check costs database egress, even when the answer is "nothing". At pg-boss's default (every 2 seconds
 * on every poller) an idle worker made about 19 checks a second and used about 20 GB a month, four times the
 * database plan's allowance. `tests/polling.test.ts` fails if the idle rate creeps back up.
 */
export const POLL_SECONDS = { waiting: 5, background: 30 } as const;

/**
 * pg-boss re-reads every queue on this timer (default 5 s) to release "flow" job dependencies.
 * This app does not use flows, so it only needs to run now and then.
 */
export const FLOW_CHECK_SECONDS = 300;

/** Queues where a person is waiting for the result. Everything else is scheduled or background work. */
const WAITING: ReadonlySet<string> = new Set<string>([
  ...JOB_QUEUES.filter((q) => q !== QUEUE_NAMES.SYSTEM_DUMMY),
  QUEUE_NAMES.PUBLISH_SCHEDULER, // "Post now" goes through here
  QUEUE_NAMES.PUBLISH_POST,
]);

/** Jobs run side by side per queue. Each one is its own poller, so it also multiplies the checks. */
const CONCURRENCY: Readonly<Record<string, number>> = {
  ...Object.fromEntries(JOB_QUEUES.map((q) => [q, 2])),
  [QUEUE_NAMES.PUBLISH_POST]: 5,
  [QUEUE_NAMES.ANALYTICS_SYNC]: 2,
  [QUEUE_NAMES.COMMENTS_DM]: 2,
};

/** The options every `boss.work` call uses. */
export function workOptions(queue: string): { localConcurrency: number; pollingIntervalSeconds: number } {
  return {
    localConcurrency: CONCURRENCY[queue] ?? 1,
    pollingIntervalSeconds: WAITING.has(queue) ? POLL_SECONDS.waiting : POLL_SECONDS.background,
  };
}
