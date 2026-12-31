import { AppError, aiPrice, type AiChoice, type AiExtras, type AiJob } from "@growth-os/shared";
import { MODELS, oneBill, type GatewayDeps } from "@growth-os/ai";
import type { JobRow } from "../runner";

export interface WritingAi {
  gateway: GatewayDeps;
  model: string;
}

/**
 * Does a job's writing with the AI the person chose, as one charge: held at the most it may cost, settled at the exact
 * cost, and nothing at all if the job fails. The fast choice is the quick model, `d.model`. Gives back what was charged.
 */
export async function withChosenAi(d: WritingAi, job: JobRow, a: { choice: AiChoice; kind: AiJob; extras?: AiExtras }, write: (ai: WritingAi) => Promise<void>): Promise<number> {
  const { choice } = a;
  const model = choice.model ?? d.model;
  // Refuse before holding credits when this server has no key for it.
  if (choice.model) {
    try {
      d.gateway.providerFor(model);
    } catch {
      throw new AppError("PROVIDER_ERROR", `${choice.label} is not switched on right now. Nothing was charged. Choose another AI.`, 503);
    }
  }
  const { most } = aiPrice(choice, a.kind, choice.model ? await ratesOf(d.gateway, model) : null, a.extras);
  try {
    const done = await oneBill(
      d.gateway,
      { orgId: job.org_id, userId: job.created_by, jobId: job.id, holdCredits: most },
      (gateway) => write({ gateway, model }),
    );
    return done.credits;
  } catch (e) {
    // Say which one failed, and that there are others.
    if (choice.model && e instanceof AppError && e.code === "PROVIDER_ERROR") {
      throw new AppError(e.code, e.message.replace(/^The AI( service)? /, `${choice.label} `).replace(/Please try again\.$/, "Try again, or choose another AI."), e.statusCode, e.details);
    }
    throw e;
  }
}

async function ratesOf(gateway: GatewayDeps, model: string) {
  if (!MODELS.find((m) => m.id === model)?.splitPrice) throw new AppError("INTERNAL_ERROR", "That AI model has no price.", 500);
  const [input, cached, write, output] = await Promise.all(["@in", "@cached", "@write", "@out"].map(async (kind) => (await gateway.costs.get(model + kind)).usdPerUnit));
  return { input: input!, cached: cached!, write: write!, output: output! };
}
