import { PLATFORM_LIMITS, renderPromptHeader, type BrandContext, type StudioPlatformId } from "@growth-os/shared";
import { wrapUntrusted } from "../gateway";

export interface Prompt {
  system: string;
  user: string;
}

/** Cap untrusted or customer-supplied text so prompts stay bounded (and a huge page cannot drown the instructions). */
export function cap(text: string | null | undefined, max: number): string {
  const t = (text ?? "").trim();
  return t.length > max ? t.slice(0, max) + "\n[truncated]" : t;
}

/**
 * The system prompt: a role, then the standard brand block (voice, banned words, the LITERAL approved facts and the
 * metric safety rule), then the working rules. Brand data is data from `brandContext`, never hard-coded.
 */
export function systemFor(role: string, ctx: BrandContext, extraRules: string[] = []): string {
  const rules = [
    "Base every claim on the evidence or brand profile you are given.",
    "Never invent statistics, follower counts, rankings, prices, quotes, customers or competitor facts.",
    "If evidence is missing, say exactly what is missing instead of guessing.",
    ...extraRules,
  ];
  return `${role}\n\n${renderPromptHeader(ctx)}\nWORKING RULES:\n${rules.map((r) => `- ${r}`).join("\n")}`;
}

/** What someone asked for on the Create screen, for the step that writes the post. */
export const requestPart = (request: string | null | undefined): string => (request ? `What the customer asked for and the idea they picked. Write that post:\n${wrapUntrusted("request", cap(request, 7000))}` : "");

/** They know their own prices and dates: those need no approved fact. */
export const requestRule = (request: string | null | undefined): string[] =>
  request
    ? [
        "Names, dates, prices, offers and numbers in the customer's own request are theirs: use them exactly as given, also when they are not in the approved facts. Leave out nothing a reader needs, such as where or when. Keep the meaning exact: something that is now so every week is not something for this week only.",
        'Fill in "language" first: the language the customer wrote the request in and its letters, such as "English", "Hindi in Hindi letters" or "Hindi in English letters" ("Kal dukaan band hai"). When they ask for a language, it is that one. Then write every word that people will read in exactly that language and those letters, for every platform, also when the topic or the notes about the brand are in another language.',
      ]
    : [];

/** Said last, by the step that writes the post: models slip back to English, or from Hindi in English letters to Hindi letters. */
export const sameLanguageRule = (request: string | null | undefined, also: readonly StudioPlatformId[]): string[] => {
  if (!request) return [];
  const otherLetters = /[^\p{Script=Latin}\P{L}]/u.test(request);
  return [
    ...(also.length ? [`Write every version, also the one for ${also.map((p) => PLATFORM_LIMITS[p].label).join(" and ")}, in the language you named.`] : []),
    ...(otherLetters ? [] : ["The request uses only Latin letters (a to z), so use only Latin letters, also for Hindi or another language that has its own."]),
  ];
};

/** The start of the answer when there is a request: a model that has named the language keeps to it. */
export const languageShape = (request: string | null | undefined): string => (request ? '"language":"",' : "");

export const JSON_ONLY = "Reply with ONLY valid JSON in exactly the shape described. No commentary and no code fences.";

/** For a step that hears what someone wants changed: what of it should be remembered for every later post. */
export const lessonRule = (of: string): string =>
  `Also fill "lesson": if ${of} shows a lasting taste of theirs that later posts should follow (length, tone, how to open or end, emojis, hashtags, words to use or avoid), say it as one instruction of at most 12 plain English words, such as "Keep captions short". If it is only about this one post (a fact, price, date, name, subject, language or a fix), "lesson" is "".`;

/** The lesson out of an answer, or "" when there is none. */
export const readLesson = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 160) : "");
