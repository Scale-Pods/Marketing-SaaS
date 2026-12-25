import { z } from "zod";
import { safeLink } from "./blog";

/**
 * What the "Draft with AI" form asks. Mostly choices, so it is quick to fill in and the answers are easy to use.
 * The same lists drive the form, the server check and the instructions for the model.
 */
export const BLOG_GOALS = [
  { id: "teach", label: "Teach something", hint: "A guide the reader can use", ask: "Teach the reader how to do or understand something. Be practical, with steps or examples." },
  { id: "sell", label: "Win customers", hint: "Shows how you solve a problem", ask: "Show how the brand solves a problem the reader has. Help first; mention the product where it truly fits." },
  { id: "announce", label: "Share news", hint: "A launch, change or event", ask: "Announce something new: what it is, who it is for, why it matters and what to do next." },
  { id: "compare", label: "Compare options", hint: "Helps the reader choose", ask: "Compare the options fairly, with when each one fits, and end with clear advice." },
] as const;

export const BLOG_LENGTHS = [
  { id: "short", label: "Short", hint: "About 500 words", words: 500 },
  { id: "medium", label: "Medium", hint: "About 900 words", words: 900 },
  { id: "long", label: "Long", hint: "About 1,500 words", words: 1500 },
] as const;

export const BLOG_TONES = [
  { id: "brand", label: "Our brand voice", ask: "Use the brand's own voice." },
  { id: "friendly", label: "Friendly", ask: "Write warmly and simply, as if to a colleague, within the brand's voice." },
  { id: "expert", label: "Expert", ask: "Write with authority and precision for a reader who knows the field, within the brand's voice." },
  { id: "story", label: "Storytelling", ask: "Open with a short, realistic scene and carry it through, within the brand's voice. Do not invent real people or customers." },
] as const;

const ids = <T extends readonly { id: string }[]>(list: T) => list.map((x) => x.id) as [T[number]["id"], ...T[number]["id"][]];

export const blogBriefSchema = z
  .object({
    /** Where the idea comes from. The worker reads the trend or plan again by its id. */
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("topic") }).strict(),
      z.object({ kind: z.literal("trend"), signalId: z.string().uuid() }).strict(),
      z.object({ kind: z.literal("strategy"), strategyId: z.string().uuid(), index: z.number().int().min(0).max(199) }).strict(),
    ]),
    topic: z.string().trim().min(5, "Say what the post is about.").max(500),
    goal: z.enum(ids(BLOG_GOALS)),
    reader: z.string().trim().max(500),
    length: z.enum(ids(BLOG_LENGTHS)),
    tone: z.enum(ids(BLOG_TONES)),
    points: z.string().trim().max(2000),
    keywords: z.array(z.string().trim().min(1).max(60)).max(8),
    /** Where the reader should go. The only address the draft may link to. */
    link: z.string().trim().max(2000).refine((l) => !l || safeLink(l) !== null, "That link is not a web address."),
    questions: z.boolean(),
    closing: z.boolean(),
  })
  .strict();

export type BlogBrief = z.infer<typeof blogBriefSchema>;

/** "seo, content plan" -> ["seo", "content plan"], without repeats. */
export function splitKeywords(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(/[,\n]/)
    .map((k) => k.trim().slice(0, 60))
    .filter((k) => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()))
    .slice(0, 8);
}
