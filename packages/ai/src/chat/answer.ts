/**
 * One question in Ask AI. The same order as every AI call: check the question -> hold credits -> call the model (which
 * may look things up first) -> check the answer -> charge what it really cost, or nothing -> record the usage.
 * The hold, the charge and the record are one database function each (ai_chat_start / ai_chat_finish).
 */
import { AppError, ASK_LIMITS, MAX_ASK_ACTIONS, askCardText, askCostUsd, holdCredits, stripAskCardNotes, type AskProposal, type AskLevel, type AskRates, type AskSource, type AskTokens, type AskFileWeight } from "@growth-os/shared";
import { mapReserveError, UNTRUSTED_DATA_RULE } from "../gateway";
import { ProviderFailure } from "../ports";
import type { ChatModerator } from "./moderation";
import type { ChatEngine, ChatHistoryTurn, ChatTool, ChatToolCall, ChatToolResult, ChatTurnResult } from "./types";

export interface AskOutcome {
  status: "done" | "failed" | "stopped";
  body: string;
  /** Why it failed, in words for the person. */
  problem: string | null;
  lookups: AskSource[];
  /** Cards suggested with this answer. None is carried out here. */
  proposals: AskProposal[];
  tokens: AskTokens;
  costUsd: number;
}

export interface AskStore {
  /** Records the question and holds the credits. Throws when refused; nothing is kept then. */
  open(holdCredits: number): Promise<{ chatId: string; answerId: string }>;
  /** Charges and saves. Returns the credits charged. */
  close(answerId: string, outcome: AskOutcome): Promise<number>;
  stopRequested(answerId: string): Promise<boolean>;
}

export interface AskArgs {
  engine: ChatEngine;
  moderator: ChatModerator;
  store: AskStore;
  rates: AskRates;
  model: string;
  level: AskLevel;
  system: string;
  tools: ChatTool[];
  /** Earlier turns and, last, the new question. */
  history: ChatHistoryTurn[];
  /** Every attached file in the chat, for sizing the hold. */
  files: AskFileWeight[];
  runTool(call: ChatToolCall): Promise<{ content: string; sources: AskSource[]; proposal?: AskProposal }>;
  onStart(ids: { chatId: string; answerId: string }): void;
  /** Must not throw: a closed window does not stop the accounting. */
  onText(piece: string): void;
  onLookup(toolName: string): void;
  onError(what: string, detail: string): void;
  timeoutMs?: number;
  stopCheckMs?: number;
}

export interface AskResult extends AskOutcome {
  chatId: string;
  answerId: string;
  credits: number;
}

const LIMIT_REACHED = "No more lookups can be made for this answer. Answer now with what you have, and say what you could not check.";
const CARDS_FULL = "There are already five cards on this answer, so this one was not added. Suggest no more and answer now.";
const CARD_ONLY = "I have put it in a card below for you to check.";
const CUT_OFF = "\n\n_The answer reached the length limit of this level and was cut off._";
const addTokens = (a: AskTokens, b: AskTokens): AskTokens => ({ input: a.input + b.input, cached: a.cached + b.cached, write: a.write + b.write, output: a.output + b.output });
const guess = (chars: number) => Math.ceil(chars / 4);

export async function answerQuestion(a: AskArgs): Promise<AskResult> {
  const question = a.history.at(-1);
  if (!question || question.role !== "user") throw new AppError("INTERNAL_ERROR", "There is no question to answer.", 500);
  const images = (question.files ?? []).filter((f) => f.contentType.startsWith("image/")).map((f) => `data:${f.contentType};base64,${f.base64}`);
  // free and safe to repeat, so one dropped connection does not lose a question or a finished answer
  const check = async (failedSays: string, text: string, pictures?: string[]) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await a.moderator.flagged(text, pictures);
      } catch (e) {
        a.onError("safety check failed", e instanceof Error ? e.message : String(e));
        if (attempt === 0 && e instanceof ProviderFailure && e.retryable) continue;
        throw new AppError("PROVIDER_ERROR", `The safety check is not answering, so ${failedSays}. Nothing was charged. Please try again.`, 502);
      }
    }
  };
  if (await check("this was not sent", question.text, images)) {
    throw new AppError("VALIDATION_ERROR", "That question was blocked by our safety check. Nothing was sent or charged.", 422);
  }

  const chatChars = a.history.reduce((n, t) => n + t.text.length, 0);
  const hold = holdCredits(a.rates, a.level, chatChars, a.files);
  let ids: { chatId: string; answerId: string };
  try {
    ids = await a.store.open(hold);
  } catch (e) {
    throw e instanceof AppError ? e : mapReserveError(e);
  }
  a.onStart(ids);

  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(a.timeoutMs ?? 270_000)]);
  const watcher = setInterval(() => {
    a.store.stopRequested(ids.answerId).then(
      (wanted) => wanted && stop.abort(),
      (e) => a.onError("could not check for a stop request", e instanceof Error ? e.message : String(e)),
    );
  }, a.stopCheckMs ?? 1_500);

  let body = "";
  let tokens: AskTokens = { input: 0, cached: 0, write: 0, output: 0 };
  const lookups = new Map<string, AskSource>();
  const proposals: AskProposal[] = [];
  let problem: string | null = null;
  let status: AskOutcome["status"] = "done";
  // what the turn under way has read and written, for counting a turn that is stopped part way
  let inFlight = 0;
  let written = 0;

  try {
    const session = a.engine({ model: a.model, level: a.level, system: `${a.system}\n\n${UNTRUSTED_DATA_RULE}`, tools: a.tools, history: a.history });
    let context = guess(chatChars + a.system.length) + 2_000;
    const maxOutput = ASK_LIMITS.maxOutputTokens[a.level];
    let closed = false;

    for (let round = 0; ; round++) {
      const turn = async (): Promise<ChatTurnResult> => {
        for (let attempt = 0; ; attempt++) {
          written = 0;
          inFlight = context;
          try {
            return await session.turn({
              maxOutputTokens: Math.max(1_024, maxOutput - tokens.output),
              signal,
              onText(piece) {
                // text from a later turn starts its own paragraph
                const text = written === 0 && body && !body.endsWith("\n") ? `\n\n${piece}` : piece;
                written += piece.length;
                body += text;
                a.onText(text);
              },
            });
          } catch (e) {
            // once any of it has been shown, a second try would repeat it
            if (attempt === 0 && !written && !signal.aborted && e instanceof ProviderFailure && e.retryable) continue;
            throw e;
          }
        }
      };
      const result = await turn();
      tokens = addTokens(tokens, result.usage);
      inFlight = 0;
      written = 0;

      if (result.stop === "refused") {
        status = "failed";
        problem = "The model declined to answer this. Nothing was charged. Try putting it another way, or choose another model.";
        break;
      }
      if (result.stop === "length") {
        if (body.trim()) body += CUT_OFF;
        else {
          status = "failed";
          problem = "The model used up its length limit before writing an answer. Nothing was charged. Ask a narrower question or choose a higher level.";
        }
        break;
      }
      if (result.stop === "done") {
        if (!stripAskCardNotes(body).trim() && !proposals.length) {
          status = "failed";
          problem = "The model sent an empty answer. Nothing was charged. Please try again.";
        }
        break;
      }
      // it wants to look things up
      if (closed) {
        if (!body.trim() && !proposals.length) {
          status = "failed";
          problem = "This needed more lookups than one answer allows. Nothing was charged. Ask about one thing at a time.";
        }
        break;
      }
      const spent = askCostUsd(a.rates, tokens) * 100;
      closed = round + 1 >= ASK_LIMITS.maxLookupRounds || spent >= hold * 0.6;
      const answered = await Promise.all(
        result.calls.map(async (call): Promise<ChatToolResult & { proposal?: AskProposal }> => {
          const base = { id: call.id, name: call.name };
          if (round >= ASK_LIMITS.maxLookupRounds) return { ...base, content: LIMIT_REACHED, isError: true };
          if (!call.args) return { ...base, content: "The arguments could not be read. Send them again as a JSON object.", isError: true };
          a.onLookup(call.name);
          try {
            const found = await a.runTool(call);
            for (const s of found.sources) lookups.set(s.href + s.label, s);
            return { ...base, content: found.content.slice(0, ASK_LIMITS.maxLookupChars) + (closed ? `\n\n${LIMIT_REACHED}` : ""), isError: false, proposal: found.proposal };
          } catch (e) {
            // the model is told, so it says so instead of answering as though there were nothing there
            a.onError(`lookup ${call.name} failed`, e instanceof Error ? e.message : String(e));
            return { ...base, content: "This lookup failed. Tell the person this could not be read just now.", isError: true };
          }
        }),
      );
      // kept in the order the model asked, up to the limit
      const results: ChatToolResult[] = answered.map(({ proposal, ...r }) => {
        if (!proposal) return r;
        if (proposals.length >= MAX_ASK_ACTIONS) return { ...r, content: CARDS_FULL, isError: true };
        proposals.push(proposal);
        return r;
      });
      context += result.usage.output + results.reduce((n, r) => n + guess(r.content.length), 0);
      session.results(results);
      if (await a.store.stopRequested(ids.answerId)) stop.abort();
      if (signal.aborted) throw new ProviderFailure("stopped between turns", null, false);
    }

    body = stripAskCardNotes(body);
    if (status === "done" && !body.trim() && proposals.length) body = CARD_ONLY;
    // the cards are words the model wrote too
    const shown = [body, ...proposals.map((p) => `${askCardText(p.show)}\n${String(p.params.description ?? "")}`)].join("\n\n");
    if (status === "done" && (await check("the answer could not be checked and was not kept", shown))) {
      status = "failed";
      problem = "The answer was blocked by our safety check. Nothing was charged.";
    }
  } catch (e) {
    // the turn under way was billed to us for what it read and wrote
    const part: AskTokens = { input: inFlight, cached: 0, write: 0, output: guess(written) };
    tokens = addTokens(tokens, part);
    if (stop.signal.aborted) {
      status = "stopped";
    } else {
      status = "failed";
      const timedOut = signal.aborted;
      problem = e instanceof AppError
        ? e.message
        : timedOut
          ? "The answer took too long. Nothing was charged. Try a lower level or a narrower question."
          : "The model did not answer. Nothing was charged. Try again, or choose another model.";
      a.onError("ask failed", e instanceof Error ? e.message : String(e));
    }
  } finally {
    clearInterval(watcher);
  }

  // a stopped answer may have been part way through copying a note
  body = stripAskCardNotes(body);
  const outcome: AskOutcome = {
    status,
    // a failed answer is not kept: it was either not shown or has to be withdrawn
    body: status === "failed" ? "" : body,
    problem,
    lookups: [...lookups.values()].slice(0, 30),
    proposals: status === "failed" ? [] : proposals,
    tokens,
    costUsd: askCostUsd(a.rates, tokens),
  };
  const credits = await a.store.close(ids.answerId, outcome);
  return { ...outcome, ...ids, credits };
}
