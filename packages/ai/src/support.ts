/**
 * One question to the help assistant.
 *
 * ScalePods pays for these, not the customer, so this does not use the credit ledger (docs/adr/0006). It keeps the
 * same order as every other AI call: hold the estimated cost against a limit -> call -> record what it really cost,
 * or what a failure cost. The limits are checked by the database inside `budget.open`, before anything is paid for.
 */
import { AppError, SUPPORT_LIMITS, createAnswerFilter, splitAnswer } from "@growth-os/shared";
import { costUsd, estimateTokens, type CostSource } from "./costs";
import { UNTRUSTED_DATA_RULE } from "./gateway";
import { ProviderFailure } from "./ports";

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface ChatRequest {
  model: string;
  system: string;
  history: ChatTurn[];
  user: string;
  maxOutputTokens: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Text arrives in pieces; the token counts come back when it ends. */
export interface ChatProvider {
  stream(req: ChatRequest): AsyncGenerator<string, ChatUsage, void>;
}

export interface SupportResult {
  status: "done" | "failed";
  body: string;
  screens: string[];
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface SupportBudget {
  /** Checks the limits, holds the estimate and records the question. Throws an AppError when refused. */
  open(args: { estimateUsd: number }): Promise<{ conversationId: string; answerId: string }>;
  close(answerId: string, result: SupportResult): Promise<void>;
}

export interface SupportArgs {
  provider: ChatProvider;
  costs: CostSource;
  budget: SupportBudget;
  model: string;
  system: string;
  history: ChatTurn[];
  user: string;
  /** Screen ids this person can open. A button is never made for anything else. */
  allowedScreens: readonly string[];
  onStart?(ids: { conversationId: string; answerId: string }): void;
  /** Called with text that is safe to show. Must not throw: a closed browser does not stop the accounting. */
  onText(piece: string): void;
  timeoutMs?: number;
}

const TRIES = 2;

export async function answerSupportQuestion(a: SupportArgs): Promise<{ conversationId: string; answerId: string; body: string; screens: string[] }> {
  const row = await a.costs.get(a.model);
  const system = `${a.system}\n\n${UNTRUSTED_DATA_RULE}`;
  const sent = estimateTokens(system + a.history.map((t) => t.text).join("") + a.user) + 200;
  const price = (tokens: number) => costUsd(row, tokens / 1000);
  const ids = await a.budget.open({ estimateUsd: price(sent + SUPPORT_LIMITS.maxOutputTokens) });
  a.onStart?.(ids);

  const filter = createAnswerFilter();
  let raw = "";
  let usage: ChatUsage | null = null;
  let failure: unknown = null;

  for (let attempt = 0; attempt < TRIES; attempt++) {
    failure = null;
    try {
      const stream = a.provider.stream({
        model: a.model,
        system,
        history: a.history,
        user: a.user,
        maxOutputTokens: SUPPORT_LIMITS.maxOutputTokens,
        temperature: 0.2,
        signal: AbortSignal.timeout(a.timeoutMs ?? 45_000),
      });
      for (;;) {
        const step = await stream.next();
        if (step.done) {
          usage = step.value;
          break;
        }
        raw += step.value;
        const safe = filter.push(step.value);
        if (safe) a.onText(safe);
      }
      if (!raw.trim()) failure = new ProviderFailure("the answer was empty", null, false);
    } catch (e) {
      failure = e;
    }
    // once any text has been shown, a second attempt would repeat it
    if (!failure || raw || !(failure instanceof ProviderFailure && failure.retryable)) break;
  }

  if (failure) {
    // Nothing came back: nothing was billed. Something came back: count what was sent and received.
    const out = raw ? estimateTokens(raw) : 0;
    await a.budget.close(ids.answerId, {
      status: "failed",
      body: "",
      screens: [],
      model: a.model,
      inputTokens: raw ? sent : 0,
      outputTokens: out,
      costUsd: raw ? price(sent + out) : 0,
    });
    throw new AppError("PROVIDER_ERROR", "The assistant could not answer just now. Please try again.", 502, {
      reason: failure instanceof Error ? failure.message : String(failure),
    });
  }

  const rest = filter.end();
  if (rest) a.onText(rest);
  const { body, screens } = splitAnswer(raw, a.allowedScreens);
  const inputTokens = usage?.inputTokens || sent;
  const outputTokens = usage?.outputTokens || estimateTokens(raw);
  await a.budget.close(ids.answerId, { status: "done", body, screens, model: a.model, inputTokens, outputTokens, costUsd: price(inputTokens + outputTokens) });
  return { ...ids, body, screens };
}
