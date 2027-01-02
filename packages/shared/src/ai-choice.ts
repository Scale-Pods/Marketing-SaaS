// The AI a person picks for an Intelligence report or a strategy, and what it is likely to cost. Shared by the screens,
// the server and the worker, so the price shown is the price that is held. Prices live in the database (ai_cost_table).
import { ASK_PROVIDER_LABELS, askCostUsd, askModel, type AskProviderId, type AskRates } from "./ask-ai";
import { CREDIT_DEFAULTS } from "./constants";
import { ESTIMATED_CREDITS } from "./queues";

export const AI_CHOICE_IDS = ["fast", "claude", "gemini", "openai"] as const;
export type AiChoiceId = (typeof AI_CHOICE_IDS)[number];

export interface AiChoice {
  id: AiChoiceId;
  label: string;
  /** Null: the quick model every other writing job uses, which the server sets. */
  model: string | null;
  provider: AskProviderId;
  note: string;
  /** How many tokens it takes for the same job, next to the others. Claude counts and writes more. */
  size?: { input: number; output: number };
}

export const AI_CHOICES: readonly AiChoice[] = [
  { id: "fast", label: "Fast", model: null, provider: "openai", note: "Quick and cheap. Good for a first draft." },
  { id: "claude", label: ASK_PROVIDER_LABELS.anthropic, model: "claude-sonnet-5-6", provider: "anthropic", note: "A stronger model from Anthropic.", size: { input: 1.6, output: 2.9 } },
  { id: "gemini", label: ASK_PROVIDER_LABELS.google, model: "gemini-3.8-flash", provider: "google", note: "A stronger model from Google." },
  { id: "openai", label: ASK_PROVIDER_LABELS.openai, model: "gpt-6.2-sol", provider: "openai", note: "A stronger model from OpenAI." },
];

/** Selected until someone picks another. */
export const DEFAULT_AI_CHOICE: AiChoiceId = "fast";

export const aiChoice = (id: unknown): AiChoice => AI_CHOICES.find((c) => c.id === id) ?? AI_CHOICES[0]!;

/** The choice a finished report or strategy was made with, from the model kept on it. */
export const aiChoiceOf = (model: string | null | undefined): AiChoice => AI_CHOICES.find((c) => c.model !== null && c.model === model) ?? AI_CHOICES[0]!;

/** How a model is named to people: "Claude Sonnet 5.6". */
export const aiModelName = (model: string | null | undefined): string | null => (model ? (askModel(model)?.label ?? model) : null);

/** A calendar is a part of a strategy, and the only one whose size follows the length of the plan. */
export type AiJob = "report" | "strategy" | "section" | "calendar";
const KIND: Record<AiJob, string> = { report: "intelligence.generate", strategy: "strategy.generate", section: "strategy.regenerate_section", calendar: "strategy.regenerate_section" };

/** Tokens a job usually takes, the model's own thinking included: a little over what real runs took on 31 Dec 2026. */
const TYPICAL: Record<AiJob, { input: number; output: number }> = {
  report: { input: 18_000, output: 3_300 },
  strategy: { input: 17_500, output: 2_700 },
  section: { input: 1_900, output: 500 },
  calendar: { input: 2_100, output: 650 },
};
/** A month has about four times the posts of a week to write. */
const MONTH_OUTPUT = 2_400;
/** Parts a report usually has written by the AI. */
const REPORT_PARTS = 7;

export interface AiPrice {
  /** What it usually comes to. */
  about: number;
  /** What is held while it runs. The charge is the exact cost and never more than this. */
  most: number;
}

/** What makes some jobs bigger: a report's pages and the parts written from them, a strategy's length. */
export interface AiExtras {
  parts?: number;
  credits?: number;
  scope?: "day" | "week" | "month";
}

/** The price of a job. `rates` are the chosen model's own; the fast one has a fixed estimate. Both are charged at exact cost. */
export function aiPrice(choice: AiChoice, job: AiJob, rates: AskRates | null, extras: AiExtras = {}): AiPrice {
  const { parts = 0, credits = 0, scope } = extras;
  const { size = { input: 1, output: 1 } } = choice;
  const tokens = { input: TYPICAL[job].input * size.input, output: (TYPICAL[job].output + (scope === "month" ? MONTH_OUTPUT : 0)) * size.output, cached: 0, write: 0 };
  const one = choice.model === null || !rates ? (ESTIMATED_CREDITS[KIND[job]] ?? 1) : askCostUsd(rates, tokens) * CREDIT_DEFAULTS.CREDITS_PER_USD;
  const writing = Math.ceil(Math.round(one * (1 + parts / REPORT_PARTS) * 1e4) / 1e4);
  // Well over: a long website is read by four of a report's parts, and an answer may need a second try.
  return { about: writing + credits, most: Math.max(Math.ceil(writing * 2.5), writing + 5) + credits };
}

/** "1 credit", "6 credits". */

export interface AiOption extends AiPrice {
  id: AiChoiceId;
  label: string;
  /** "Claude Sonnet 5.6"; null for the fast one. */
  name: string | null;
  note: string;
}

/** What can be picked now: the fast one always, the others when their maker is switched on and has a price. */
/** What three ideas usually cost with each AI that can be picked on the Create screen. The fast one first. */
export function createAiOptions(makers: readonly string[], rates: ReadonlyMap<string, AskRates>): { id: AiChoiceId; label: string; name: string | null; credits: number }[] {
  return AI_CHOICES.flatMap((c) => {
    const rate = c.model ? (rates.get(c.model) ?? null) : null;
    if (c.model && (!makers.includes(c.provider) || !rate)) return [];
    const size = c.size ?? { input: 1, output: 1 };
    const usd = c.model && rate ? askCostUsd(rate, { input: 3_500 * size.input, output: 1_200 * size.output, cached: 0, write: 0 }) : 0;
    return [{ id: c.id, label: c.label, name: aiModelName(c.model), credits: Math.max(1, Math.ceil(Math.round(usd * CREDIT_DEFAULTS.CREDITS_PER_USD * 1e4) / 1e4)) }];
  });
}

export function aiOptions(job: AiJob, makers: readonly string[], rates: ReadonlyMap<string, AskRates>, extras?: AiExtras): AiOption[] {
  return AI_CHOICES.flatMap((c) => {
    const rate = c.model ? (rates.get(c.model) ?? null) : null;
    if (c.model && (!makers.includes(c.provider) || !rate)) return [];
    return [{ id: c.id, label: c.label, name: aiModelName(c.model), note: c.note, ...aiPrice(c, job, rate, extras) }];
  });
}
