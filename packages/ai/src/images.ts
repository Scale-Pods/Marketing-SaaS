import { AppError, COST_CAPS } from "@growth-os/shared";
import { costUsd, usdToCredits, type CostSource } from "./costs";
import { mapReserveError } from "./gateway";
import { getModel } from "./models";
import { ProviderFailure, type CreditLedger, type Moderator, type UsageRecorder } from "./ports";

export interface ImageBytes {
  data: Uint8Array;
  mimeType: string;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  aspectRatio: string;
  /** Steers layout and look. OpenAI uses its edits endpoint; Gemini takes it as an inline image part. */
  reference?: ImageBytes | null;
  signal?: AbortSignal;
}

/** One image per call. Variants and carousel slides are separate calls, so each is priced and retried on its own. */
export interface ImageProvider {
  generate(req: ImageRequest): Promise<ImageBytes>;
}

export interface ImageDeps {
  ledger: CreditLedger;
  usage: UsageRecorder;
  costs: CostSource;
  imageProviderFor: (model: string) => ImageProvider;
  moderator?: Moderator;
  sleep?: (ms: number) => Promise<void>;
}

const TRIES = 3;
const TIMEOUT_MS = 150_000;

/**
 * How many priced units one image is. Prices are per square image; OpenAI renders tall and wide images at
 * 1024x1536 / 1536x1024 and charges about half as much again for them.
 */
export function imageUnits(model: string, aspectRatio: string): number {
  let provider: string;
  try {
    provider = getModel(model).provider;
  } catch {
    provider = "unknown";
  }
  return provider === "openai" && aspectRatio !== "1:1" ? 1.5 : 1;
}

/** The estimate shown before generating: the same numbers the job reserves. */
export async function estimateImages(costs: CostSource, a: { model: string; aspectRatio: string; count: number }): Promise<{ usd: number; credits: number }> {
  const row = await costs.get(a.model);
  const usd = costUsd(row, imageUnits(a.model, a.aspectRatio) * a.count);
  return { usd, credits: usdToCredits(usd) };
}

export interface ImageRunArgs {
  orgId: string;
  userId: string | null;
  /** ONE reservation per job, keyed by the job id, so the rescue job can return it if the worker dies. */
  jobId: string;
  model: string;
  aspectRatio: string;
  /** Most images this run may make. Reserved up front; only the images actually made are charged. */
  maxImages: number;
}

export type GenerateImage = (req: { prompt: string; reference?: ImageBytes | null }) => Promise<ImageBytes>;

/**
 * Billing for one image job (a set of variants, a carousel, or one slide):
 * estimate -> cost ceiling -> check prompts -> reserve once -> make the images -> settle at the images actually made.
 * If the body fails, the whole reservation is released: nothing is charged for a job the customer did not get.
 * The body may keep going after one image fails (a carousel keeps its good slides); only the images made are charged.
 */
export async function runImages<T>(
  d: ImageDeps,
  a: ImageRunArgs,
  prompts: string[],
  body: (generate: GenerateImage) => Promise<T>,
): Promise<{ value: T; images: number; credits: number; costUsd: number }> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if (a.maxImages < 1 || a.maxImages > 8) throw new AppError("VALIDATION_ERROR", "Choose between 1 and 8 images.", 400);

  const row = await d.costs.get(a.model);
  const perImage = imageUnits(a.model, a.aspectRatio);
  const estimateUsd = costUsd(row, perImage * a.maxImages);
  if (estimateUsd > COST_CAPS.JOB_USD_DEFAULT) {
    throw new AppError("VALIDATION_ERROR", "This would cost more than the limit for one job. Choose fewer images or a cheaper model.", 400);
  }

  // Resolve the provider BEFORE reserving: a missing key refuses the job without leaving a reservation behind.
  const provider = d.imageProviderFor(a.model);

  // The prompts are checked before anything is reserved or spent.
  if (d.moderator) {
    for (const p of prompts) {
      const v = await d.moderator.check(p);
      if (v.flagged) throw new AppError("VALIDATION_ERROR", "This prompt was blocked by our safety check. Nothing was charged. Please change it.", 422, { blocked: true });
    }
  }

  try {
    await d.ledger.reserve({ orgId: a.orgId, userId: a.userId, jobId: a.jobId, credits: usdToCredits(estimateUsd) });
  } catch (e) {
    throw mapReserveError(e);
  }

  let made = 0;
  const generate: GenerateImage = async (req) => {
    if (made >= a.maxImages) throw new AppError("INTERNAL_ERROR", "Tried to make more images than were paid for.", 500);
    let last: ProviderFailure | null = null;
    for (let i = 0; i < TRIES; i++) {
      try {
        const img = await provider.generate({ model: a.model, prompt: req.prompt, aspectRatio: a.aspectRatio, reference: req.reference, signal: AbortSignal.timeout(TIMEOUT_MS) });
        made++;
        return img;
      } catch (e) {
        if (!(e instanceof ProviderFailure)) throw e;
        last = e;
        if (!e.retryable || i === TRIES - 1) break;
        await sleep(1000 * 2 ** i);
      }
    }
    throw new AppError("PROVIDER_ERROR", imageFailureMessage(last), 502, { status: last?.status ?? null });
  };

  let value: T;
  try {
    value = await body(generate);
  } catch (e) {
    await d.ledger.release({ orgId: a.orgId, jobId: a.jobId });
    if (e instanceof AppError) throw e;
    throw new AppError("INTERNAL_ERROR", "Something went wrong while making the images. Nothing was charged.", 500);
  }

  const units = perImage * made;
  const usd = costUsd(row, units);
  const credits = made > 0 ? usdToCredits(usd) : 0;
  await d.ledger.settle({ orgId: a.orgId, jobId: a.jobId, actualCredits: credits });
  if (made > 0) await d.usage.record({ orgId: a.orgId, userId: a.userId, jobId: a.jobId, model: a.model, units, costUsd: usd, credits });
  return { value, images: made, credits, costUsd: usd };
}

function imageFailureMessage(f: ProviderFailure | null): string {
  if (f?.status === 400 && /safety|policy|moderation|blocked/i.test(f.message)) {
    return "The image service refused this prompt under its safety rules. Change the prompt and try again.";
  }
  return "The image service did not return an image. Please try again.";
}
