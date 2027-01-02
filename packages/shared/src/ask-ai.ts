// Ask AI: which models can be chosen, what a question is likely to cost, and the limits. Shared by the screen and the
// server so both say the same thing. Prices live in the database (`ai_cost_table`, "<model>@in" and so on).
import { creditsText, moneyNote } from "./money";
import { z } from "zod";
import { CREDIT_DEFAULTS } from "./constants";

export type AskProviderId = "anthropic" | "openai" | "google";
export type AskTier = "fast" | "balanced" | "best" | "top";
export const ASK_LEVELS = ["low", "medium", "high", "xhigh"] as const;
export type AskLevel = (typeof ASK_LEVELS)[number];

export const ASK_LEVEL_LABELS: Record<AskLevel, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high" };
export const ASK_TIER_LABELS: Record<AskTier, string> = { fast: "Fast", balanced: "Balanced", best: "Best", top: "Top" };
export const ASK_PROVIDER_LABELS: Record<AskProviderId, string> = { anthropic: "Claude", openai: "OpenAI", google: "Gemini" };

export interface AskModel {
  id: string;
  label: string;
  provider: AskProviderId;
  tier: AskTier;
  /** The effort levels this model takes. */
  levels: readonly AskLevel[];
}

const ALL = ASK_LEVELS;
const UP_TO_HIGH = ["low", "medium", "high"] as const;

export const ASK_MODELS: readonly AskModel[] = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", provider: "anthropic", tier: "fast", levels: ALL },
  { id: "gpt-6-luna", label: "GPT-6 Luna", provider: "openai", tier: "fast", levels: ALL },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite", provider: "google", tier: "fast", levels: UP_TO_HIGH },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", provider: "anthropic", tier: "balanced", levels: ALL },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", provider: "openai", tier: "balanced", levels: ALL },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", provider: "google", tier: "balanced", levels: UP_TO_HIGH },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", provider: "anthropic", tier: "best", levels: ALL },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", provider: "google", tier: "best", levels: UP_TO_HIGH },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", provider: "anthropic", tier: "top", levels: ALL },
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", provider: "openai", tier: "top", levels: ALL },
];

export const askModel = (id: string): AskModel | undefined => ASK_MODELS.find((m) => m.id === id);

/** The top models come with these plans only. */
export const ASK_TOP_PLANS: readonly string[] = ["agency", "enterprise"];

/** Viewers read; they do not spend the workspace's credits. */
export const canAsk = (role: string): boolean => role !== "viewer";

/** What this person may pick: a key is set for the company, the plan includes it and the admins allow it. */
export function askModelsFor(args: { providers: readonly AskProviderId[]; planId: string; allowed: readonly string[] | null }): AskModel[] {
  return ASK_MODELS.filter(
    (m) =>
      args.providers.includes(m.provider) &&
      (m.tier !== "top" || ASK_TOP_PLANS.includes(args.planId)) &&
      (args.allowed === null || args.allowed.includes(m.id)),
  );
}

/** Balanced unless there is none; Claude first, as the plan says, then whatever is switched on. */
export function defaultAskModel(models: readonly AskModel[]): AskModel | undefined {
  return models.find((m) => m.tier === "balanced") ?? models.find((m) => m.tier === "fast") ?? models[0];
}

/** The level asked for if the model takes it, otherwise the nearest one it does. */
export function levelFor(model: AskModel, wanted: AskLevel): AskLevel {
  if (model.levels.includes(wanted)) return wanted;
  const at = ASK_LEVELS.indexOf(wanted);
  return [...model.levels].reverse().find((l) => ASK_LEVELS.indexOf(l) <= at) ?? model.levels[0]!;
}

export const ASK_LIMITS = {
  maxQuestionChars: 8000,
  maxAnswersPerDay: 100,
  /** Turns in which the model may look things up before it has to answer. */
  maxLookupRounds: 4,
  maxFiles: 4,
  maxFilesPerChat: 10,
  /** All the files of one chat together: they are sent again with every question. */
  maxChatFileBytes: 14 * 1024 * 1024,
  maxImageBytes: 10 * 1024 * 1024,
  maxPdfBytes: 4 * 1024 * 1024,
  maxPdfPages: 50,
  /** Past this much text a chat is closed to new questions: long chats cost more and some models price them higher. */
  maxChatChars: 160_000,
  /** One lookup's answer is cut to this. */
  maxLookupChars: 12_000,
  /** All written text of one answer, thinking included. */
  maxOutputTokens: { low: 4_000, medium: 8_000, high: 16_000, xhigh: 32_000 } satisfies Record<AskLevel, number>,
  /** The most held for one answer. Unused credits come back. */
  maxHoldUsd: 2,
  /** A pending answer older than this is closed and its credits returned. */
  staleMinutes: 10,
} as const;

/** USD per 1,000 tokens. */
export interface AskRates {
  input: number;
  cached: number;
  write: number;
  output: number;
}

export interface AskTokens {
  input: number;
  cached: number;
  write: number;
  output: number;
}

export function askCostUsd(rates: AskRates, t: AskTokens): number {
  const usd = (t.input * rates.input + t.cached * rates.cached + t.write * rates.write + t.output * rates.output) / 1000;
  return Math.round(usd * 1e6) / 1e6;
}

/** What the system prompt and the list of lookups weigh, roughly. */
export const ASK_BASE_TOKENS = 4_000;
const TYPICAL_OUTPUT: Record<AskLevel, number> = { low: 700, medium: 1_500, high: 4_000, xhigh: 9_000 };
const IMAGE_TOKENS = 1_600;
const PDF_PAGE_TOKENS = 2_500;

export interface AskFileWeight {
  contentType: string;
  size: number;
  /** PDF pages, when they could be counted. */
  pages?: number | null;
}

export function fileTokens(files: readonly AskFileWeight[]): number {
  return files.reduce((sum, f) => {
    if (f.contentType !== "application/pdf") return sum + IMAGE_TOKENS;
    const pages = f.pages ?? Math.min(ASK_LIMITS.maxPdfPages, Math.max(5, Math.ceil(f.size / 40_000)));
    return sum + pages * PDF_PAGE_TOKENS;
  }, 0);
}

/** What a typical question would cost, in credits (not rounded), for showing before it is sent. */
export function typicalCredits(rates: AskRates, level: AskLevel, chatChars: number, files: readonly AskFileWeight[] = []): number {
  const read = ASK_BASE_TOKENS + Math.ceil(chatChars / 4) + fileTokens(files);
  // a lookup sends the whole context once more
  const usd = askCostUsd(rates, { input: read * 2 + 4_000, cached: 0, write: 0, output: TYPICAL_OUTPUT[level] });
  return usd * CREDIT_DEFAULTS.CREDITS_PER_USD;
}

export function creditsLabel(credits: number): string {
  if (credits < 1) return `under 1 credit${moneyNote(1)}`;
  return `about ${creditsText(Math.round(credits))}`;
}

/** The credits set aside before the call: enough for lookups and a long answer. */
export function holdCredits(rates: AskRates, level: AskLevel, chatChars: number, files: readonly AskFileWeight[] = []): number {
  const read = ASK_BASE_TOKENS + Math.ceil(chatChars / 3) + fileTokens(files);
  const usd = askCostUsd(rates, { input: 0, cached: 0, write: read * 3 + 15_000, output: ASK_LIMITS.maxOutputTokens[level] });
  return Math.max(1, Math.ceil(Math.min(usd, ASK_LIMITS.maxHoldUsd) * CREDIT_DEFAULTS.CREDITS_PER_USD));
}

/** Pages in a PDF, or null when the file packs them where they cannot be counted this way. */
export function pdfPages(bytes: Uint8Array): number | null {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const n = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  return n > 0 ? n : null;
}

export const askSendSchema = z
  .object({
    chatId: z.string().uuid().nullish(),
    model: z.string().max(60),
    level: z.enum(ASK_LEVELS),
    message: z.string().max(ASK_LIMITS.maxQuestionChars),
    files: z
      .array(z.object({ key: z.string().min(10).max(300), name: z.string().min(1).max(200) }).strict())
      .max(ASK_LIMITS.maxFiles)
      .default([]),
    projectId: z.string().uuid().nullish(),
    /** The person's own clock, so "due yesterday" means their yesterday. */
    timeZone: z.string().max(60).optional(),
  })
  .strict()
  .refine((v) => v.message.trim() !== "" || v.files.length > 0, { message: "Type a question or attach a file.", path: ["message"] });

export type AskSend = z.infer<typeof askSendSchema>;

/** The date today where the person is, as YYYY-MM-DD. An unknown time zone falls back to India. */
export function todayIn(timeZone: string | undefined, now: Date = new Date()): { date: string; timeZone: string } {
  for (const zone of [timeZone, "Asia/Kolkata"]) {
    if (!zone) continue;
    try {
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
      return { date, timeZone: zone };
    } catch {
      // not a time zone this server knows
    }
  }
  return { date: now.toISOString().slice(0, 10), timeZone: "UTC" };
}

/** A workspace record the answer was built from. */
export interface AskSource {
  label: string;
  href: string;
}

export const ASK_STARTERS: readonly string[] = [
  "Make me a plan and all its posts for the next month.",
  "What should I do next?",
  "Write three captions in our brand voice for our next campaign.",
  "Which of our recent posts did best, and why?",
];
