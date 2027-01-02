import { JOB_KIND_TO_QUEUE, QUEUE_NAMES } from "@growth-os/shared";
import type { Logger } from "./runner";

/** The queues whose jobs can be a step of a plan's posts, and of a plan that makes itself. */
export const POST_STEPS: ReadonlySet<string> = new Set([QUEUE_NAMES.AI_TEXT, QUEUE_NAMES.AI_IMAGE, QUEUE_NAMES.RENDER_CAROUSEL, QUEUE_NAMES.RENDER_VIDEO]);
export const REPEAT_STEPS: ReadonlySet<string> = new Set([QUEUE_NAMES.TRENDS_SCAN, QUEUE_NAMES.AI_TEXT]);

/** And of a post made from an idea on the Create screen. */
export const CREATE_STEPS: ReadonlySet<string> = new Set([QUEUE_NAMES.AI_TEXT, QUEUE_NAMES.AI_IMAGE, QUEUE_NAMES.RENDER_CAROUSEL, QUEUE_NAMES.RENDER_VIDEO]);

interface Deps {
  steps: ReadonlySet<string>;
  /** The jobs to queue now: for what this finished job belongs to, or for everything. */
  next(a: { jobId?: string }): Promise<{ kind: string; job_id: string }[]>;
  send(queue: string, jobId: string): Promise<void>;
  log: Logger;
}

/**
 * Keeps a plan's posts, and plans that make themselves, moving. It decides nothing itself: the database does, from the real
 * rows (plan_run_next, plan_repeat_next). It never throws, because the job that just finished is done whatever happens
 * here. Anything missed is picked up by the next tick, and a job that did not reach the queue is handed over again after
 * ten minutes.
 */
export function planRunner(d: Deps) {
  async function go(a: { jobId?: string }): Promise<void> {
    try {
      for (const j of await d.next(a)) {
        const queue = JOB_KIND_TO_QUEUE[j.kind];
        if (!queue) {
          d.log.error("a plan step has no queue", { kind: j.kind, job_id: j.job_id });
          continue;
        }
        // One that cannot be queued does not hold up the others.
        await d.send(queue, j.job_id).catch((e: unknown) => d.log.warn("a plan step was not queued, it is tried again later", { job_id: j.job_id, error: e instanceof Error ? e.message : String(e) }));
      }
    } catch (e) {
      d.log.warn("could not move the plans on", { ...(a.jobId ? { job_id: a.jobId } : {}), error: e instanceof Error ? e.message : String(e) });
    }
  }
  return {
    after: async (queue: string, jobId: string) => {
      if (d.steps.has(queue)) await go({ jobId });
    },
    tick: () => go({}),
  };
}
