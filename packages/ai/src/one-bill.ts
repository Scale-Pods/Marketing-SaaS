import { mapReserveError, type GatewayDeps } from "./gateway";
import { usdToCredits } from "./costs";
import type { UsageRecord } from "./ports";

export interface BillArgs {
  orgId: string;
  userId: string | null;
  /** The job itself: a job whose worker dies has its credits returned by this id. */
  jobId: string;
  /** Held while the job runs. The charge is never more than this. */
  holdCredits: number;
}

/**
 * One charge for a job that makes many AI calls: hold, run, then settle at what it really cost. A job that fails costs
 * nothing, however far it got. `run` gets a gateway to use as usual; its own holds and charges are folded into this one.
 */
export async function oneBill<T>(d: GatewayDeps, a: BillArgs, run: (gateway: GatewayDeps) => Promise<T>): Promise<{ value: T; credits: number; costUsd: number }> {
  try {
    await d.ledger.reserve({ orgId: a.orgId, userId: a.userId, jobId: a.jobId, credits: a.holdCredits });
  } catch (e) {
    throw mapReserveError(e);
  }

  const used: UsageRecord[] = [];
  const spentUsd = () => used.reduce((sum, u) => sum + u.costUsd, 0);
  const inner: GatewayDeps = {
    ...d,
    ledger: {
      async reserve() {
        // The next call would be ours to pay for: stop a job that really has cost all it may.
        if (used.length > 0 && usdToCredits(spentUsd()) >= a.holdCredits) throw new Error("JOB_LIMIT_REACHED");
      },
      async settle() {},
      async release() {},
    },
    usage: { record: async (u) => void used.push(u) },
  };
  // What each call cost us is kept either way; the customer's credits only when the job is delivered.
  const record = async (credits: number) => {
    let left = credits;
    for (const [i, u] of used.entries()) {
      const mine = i === used.length - 1 ? left : Math.min(left, Math.floor((credits * u.costUsd) / (spentUsd() || 1)));
      left -= mine;
      await d.usage.record({ ...u, credits: mine });
    }
  };

  let value: T;
  try {
    value = await run(inner);
  } catch (e) {
    await d.ledger.release({ orgId: a.orgId, jobId: a.jobId });
    await record(0);
    throw e;
  }
  const credits = Math.min(usdToCredits(Math.round(spentUsd() * 1e6) / 1e6), a.holdCredits);
  await d.ledger.settle({ orgId: a.orgId, jobId: a.jobId, actualCredits: credits });
  await record(credits);
  return { value, credits, costUsd: spentUsd() };
}
