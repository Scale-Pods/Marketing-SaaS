import "server-only";
import { AppError, aiChoiceOf, aiOptions, createAiOptions, createLogger, type AiChoiceId, type AiExtras, type AiJob, type AiOption } from "@growth-os/shared";
import type { OrgContext } from "@/lib/api/with-org";
import { askRates } from "@/lib/server-only/ask";

/** Which AI companies the worker, which does the writing, has a key for, and what their models cost. */
async function reach(supabase: OrgContext["supabase"]) {
  const [makers, rates] = await Promise.all([supabase.rpc("worker_ai_makers"), askRates()]);
  if (makers.error) throw new Error(makers.error.message);
  return { makers: makers.data ?? [], rates };
}

/** The AIs a person can pick for each of these jobs, with their prices. If that cannot be read, the quick one still can. */
export async function loadAiOptions(supabase: OrgContext["supabase"], job: AiJob, extras: readonly AiExtras[] = [{}]): Promise<AiOption[][]> {
  const { makers, rates } = await reach(supabase).catch((e: unknown) => {
    createLogger({}).warn("could not read the AI choices", { error: e instanceof Error ? e.message : String(e) });
    return { makers: [], rates: new Map() };
  });
  return extras.map((x) => aiOptions(job, makers, rates, x));
}

/** The AIs that can write a Create post, with what three ideas cost. */
export async function loadCreateAis(supabase: OrgContext["supabase"]) {
  const { makers, rates } = await reach(supabase).catch((e: unknown) => {
    createLogger({}).warn("could not read the AI choices", { error: e instanceof Error ? e.message : String(e) });
    return { makers: [], rates: new Map() };
  });
  return createAiOptions(makers, rates);
}

/** The picked AI, checked again on the server. */
export async function pickedAi(supabase: OrgContext["supabase"], job: AiJob, id: AiChoiceId, extras?: AiExtras): Promise<AiOption> {
  const option = (await loadAiOptions(supabase, job, [extras ?? {}]))[0]!.find((o) => o.id === id);
  if (!option) throw new AppError("VALIDATION_ERROR", "That AI is not switched on right now. Choose another.", 400);
  return option;
}

/** Writing one part of a strategy again uses the AI that wrote the rest of it. */
export const sectionAi = (supabase: OrgContext["supabase"], model: string | null, job: "section" | "calendar", scope: AiExtras["scope"]) => pickedAi(supabase, job, aiChoiceOf(model).id, { scope: job === "calendar" ? scope : undefined });
