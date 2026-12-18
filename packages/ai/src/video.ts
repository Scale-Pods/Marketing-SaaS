import { AppError, VIDEO_CEILING_USD, isVoice, videoCostModel, type ShotSeconds, type VideoEngine, type VideoRatio, type VideoResolution } from "@growth-os/shared";
import { costUsd, usdToCredits, type CostSource } from "./costs";
import { mapReserveError } from "./gateway";
import { ProviderFailure, type CreditLedger, type UsageRecorder } from "./ports";

/** The voiceover model (its price row carries the same id). */
export const SPEECH_MODEL = "gemini-3.8-flash-lite-tts";

export interface ClipRequest {
  engine: VideoEngine;
  resolution: VideoResolution;
  prompt: string;
  negative: string;
  aspectRatio: VideoRatio;
  seconds: ShotSeconds;
}

/** A video model works as a long-running operation: start it, poll it, download the result. */
export interface VideoProvider {
  start(req: ClipRequest, signal?: AbortSignal): Promise<string>;
  poll(operation: string, signal?: AbortSignal): Promise<{ done: boolean; uri?: string; error?: string }>;
  download(uri: string, signal?: AbortSignal): Promise<Uint8Array>;
}

export interface SpeechProvider {
  /** A spoken voiceover as a WAV file, and the tokens it used (for pricing). */
  speak(a: { script: string; voice: string }, signal?: AbortSignal): Promise<{ wav: Uint8Array; tokens: number }>;
}

export interface MusicProvider {
  compose(a: { prompt: string }, signal?: AbortSignal): Promise<{ audio: Uint8Array; ext: "wav" | "mp3" }>;
}

export interface VideoDeps {
  ledger: CreditLedger;
  usage: UsageRecorder;
  costs: CostSource;
  videoProviderFor: () => VideoProvider;
  speechProviderFor: () => SpeechProvider;
  musicProviderFor: () => MusicProvider;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const POLL_MS = 10_000;
const MAX_WAIT_MS = 10 * 60_000;

/** Turn a provider error into a message a customer can act on (out of credit is a different fix from try again). */
export function describeVideoFailure(e: unknown): AppError {
  const msg = e instanceof Error ? e.message : String(e);
  // The real reason goes in `details` (logged by the worker, never shown to the customer).
  const why = msg.replace(/\s+/g, " ").slice(0, 300);
  if (/QUOTA_EXCEEDED|RESOURCE_EXHAUSTED|billing|insufficient/i.test(msg))
    return new AppError("PROVIDER_ERROR", "The video service is out of credit. Nothing more was charged to you. Please tell your workspace owner.", 502, why);
  if (/AUTH_FAILED|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg))
    return new AppError("PROVIDER_ERROR", "The video service rejected our access. Nothing more was charged to you. We have been told.", 502, why);
  if (/SAFETY|blocked|policy|PROHIBITED/i.test(msg))
    return new AppError("VALIDATION_ERROR", "The video service refused this shot under its safety rules. Change the scene and try again.", 422, why);
  if (/TIMEOUT/i.test(msg)) return new AppError("PROVIDER_ERROR", "This shot took too long and was stopped. You were not charged for it. Please try again.", 504, why);
  return new AppError("PROVIDER_ERROR", "The video service did not return this shot. You were not charged for it. Please try again.", 502, why);
}

/** Make one clip: start, poll (up to 10 minutes), download. Throws a customer-readable AppError. */
export async function generateClip(
  p: VideoProvider,
  req: ClipRequest,
  o: { sleep?: (ms: number) => Promise<void>; now?: () => number; pollMs?: number; maxWaitMs?: number; onPoll?: () => void } = {},
): Promise<Uint8Array> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const pollMs = o.pollMs ?? POLL_MS;
  const maxWait = o.maxWaitMs ?? MAX_WAIT_MS;
  try {
    const op = await p.start(req, AbortSignal.timeout(60_000));
    const t0 = now();
    for (;;) {
      if (now() - t0 > maxWait) throw new Error("TIMEOUT: the clip took too long");
      await sleep(pollMs);
      o.onPoll?.();
      const r = await p.poll(op, AbortSignal.timeout(60_000));
      if (r.error) throw new Error(r.error);
      if (r.done) {
        if (!r.uri) throw new Error("no video returned");
        return await p.download(r.uri, AbortSignal.timeout(180_000));
      }
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw describeVideoFailure(e instanceof ProviderFailure ? new Error(e.message) : e);
  }
}

/** What the body of a video run may spend on. Every paid call is checked against the video's ceiling FIRST. */
export interface Spend {
  clip(req: ClipRequest, onPoll?: () => void): Promise<Uint8Array>;
  voice(a: { script: string; voice: string }): Promise<Uint8Array>;
  music(a: { prompt: string }): Promise<{ audio: Uint8Array; ext: "wav" | "mp3" }>;
  /** USD spent by this run so far. */
  spentUsd(): number;
}

export interface VideoRunArgs {
  orgId: string;
  userId: string | null;
  /** ONE reservation per run, keyed by the job id, so the rescue job can return it if the worker dies. */
  jobId: string;
  /** The price shown to the customer for this run (reserved up front). */
  estimateUsd: number;
  /** What earlier runs of the same video already cost: the ceiling applies to the whole video. */
  alreadySpentUsd: number;
}

/**
 * Billing for one video run: ceiling check -> reserve once -> run (each paid call re-checks the ceiling) -> settle at what
 * was really spent -> record usage. A run that spends nothing is released. Work that was paid for is charged even if the
 * run then stops: the handler saves each finished shot right away, so the customer keeps what they paid for.
 */
export async function runVideo<T>(d: VideoDeps, a: VideoRunArgs, body: (s: Spend) => Promise<T>): Promise<{ value: T; usd: number; credits: number }> {
  if (a.estimateUsd < 0 || a.alreadySpentUsd + a.estimateUsd > VIDEO_CEILING_USD + 1e-9) {
    throw new AppError("VALIDATION_ERROR", `This would take the video over the USD ${VIDEO_CEILING_USD} limit for one video. Shorten it or choose a cheaper engine.`, 400);
  }
  const providers = { video: d.videoProviderFor(), speech: d.speechProviderFor(), music: d.musicProviderFor() };

  try {
    await d.ledger.reserve({ orgId: a.orgId, userId: a.userId, jobId: a.jobId, credits: Math.max(1, usdToCredits(a.estimateUsd)) });
  } catch (e) {
    throw mapReserveError(e);
  }

  let spent = 0;
  const usage = new Map<string, { units: number; usd: number }>();
  const add = (model: string, units: number, usd: number) => {
    const cur = usage.get(model) ?? { units: 0, usd: 0 };
    usage.set(model, { units: cur.units + units, usd: cur.usd + usd });
    spent += usd;
  };
  /** Refuse a paid call that would take the whole video over the ceiling (before the provider is touched). */
  const guard = (usd: number) => {
    if (a.alreadySpentUsd + spent + usd > VIDEO_CEILING_USD + 1e-9) {
      throw new AppError("VALIDATION_ERROR", `This shot would take the video over the USD ${VIDEO_CEILING_USD} limit for one video. It was not made and you were not charged for it.`, 400);
    }
  };

  const spend: Spend = {
    async clip(req, onPoll) {
      const model = videoCostModel(req.engine, req.resolution);
      const row = await d.costs.get(model);
      const usd = costUsd(row, req.seconds);
      guard(usd);
      const bytes = await generateClip(providers.video, req, { sleep: d.sleep, now: d.now, onPoll });
      add(model, req.seconds, usd);
      return bytes;
    },
    async voice(v) {
      if (!isVoice(v.voice)) throw new AppError("VALIDATION_ERROR", "That voice is not available.", 400);
      const row = await d.costs.get(SPEECH_MODEL);
      try {
        const r = await providers.speech.speak(v, AbortSignal.timeout(120_000));
        const usd = costUsd(row, r.tokens / 1000);
        guard(usd);
        add(SPEECH_MODEL, r.tokens / 1000, usd);
        return r.wav;
      } catch (e) {
        if (e instanceof AppError) throw e;
        const cause = e instanceof Error ? e.message.slice(0, 200) : "unknown";
        throw new AppError("PROVIDER_ERROR", "The voiceover could not be made. You were not charged for it. Please try again.", 502, { cause });
      }
    },
    async music(m) {
      const row = await d.costs.get("lyria-3-clip-preview");
      const usd = costUsd(row, 1);
      guard(usd);
      try {
        const r = await providers.music.compose(m, AbortSignal.timeout(180_000));
        add("lyria-3-clip-preview", 1, usd);
        return r;
      } catch (e) {
        if (e instanceof AppError) throw e;
        throw new AppError("PROVIDER_ERROR", "The music could not be made. You were not charged for it. Please try again.", 502);
      }
    },
    spentUsd: () => spent,
  };

  const finish = async () => {
    const usd = Math.round(spent * 1e6) / 1e6;
    const credits = usd > 0 ? usdToCredits(usd) : 0;
    if (credits === 0) await d.ledger.release({ orgId: a.orgId, jobId: a.jobId });
    else await d.ledger.settle({ orgId: a.orgId, jobId: a.jobId, actualCredits: credits });
    // One usage row per model; the whole charge is attributed to the most expensive one so the rows add up.
    const rows = [...usage.entries()].sort((x, y) => y[1].usd - x[1].usd);
    for (const [i, [model, u]] of rows.entries()) {
      await d.usage.record({ orgId: a.orgId, userId: a.userId, jobId: a.jobId, model, units: u.units, costUsd: u.usd, credits: i === 0 ? credits : 0 });
    }
    return { usd, credits };
  };

  let value: T;
  try {
    value = await body(spend);
  } catch (e) {
    // Paid work is kept and charged; nothing spent means nothing charged. The handler reads the amount from spend.spentUsd().
    await finish();
    if (e instanceof AppError) throw e;
    throw new AppError("INTERNAL_ERROR", "Something went wrong while making the video. Anything already finished was kept.", 500);
  }
  const { usd, credits } = await finish();
  return { value, usd, credits };
}
