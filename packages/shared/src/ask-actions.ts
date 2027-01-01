// What Ask AI may suggest. A suggestion is a card, and it is done only when its person presses the button. The board's cards are
// carried out by the database (ai_chat_action_confirm), the journey's by the same server actions as the buttons on the screens.
// Pressing is the person's own decision, with their own rights: approving a plan or scheduling posts happens no other way.
// Nothing here posts at once, and nothing deletes.
import { z } from "zod";

export const BOARD_ACTION_KINDS = ["create_task", "change_task", "send_for_check"] as const;
export const JOURNEY_ACTION_KINDS = ["save_business", "build_plan", "make_posts", "schedule_posts", "repeat_plans"] as const;
export type JourneyActionKind = (typeof JOURNEY_ACTION_KINDS)[number];
export const isJourneyAction = (kind: string): kind is JourneyActionKind => (JOURNEY_ACTION_KINDS as readonly string[]).includes(kind);
export const ASK_ACTION_KINDS = [...BOARD_ACTION_KINDS, ...JOURNEY_ACTION_KINDS] as const;
export type AskActionKind = (typeof ASK_ACTION_KINDS)[number];
export type AskActionStatus = "pending" | "running" | "done" | "dismissed";

/** What came of a journey card. */
export interface AskActionResult {
  text: string;
  /** Where to see it. */
  href?: string;
  /** What to ask for next, offered as a button that fills in the question. */
  say?: string;
  /** The plan being made: the card follows it. */
  build?: string;
}

/** What the card says, in words. */
export interface AskCard {
  title: string;
  rows: [string, string][];
  /** The words on the button, when they depend on what it will do. */
  button?: string;
}

export interface AskProposal {
  kind: AskActionKind;
  /** What pressing the button will do. */
  params: Record<string, unknown>;
  show: AskCard;
}

export const MAX_ASK_ACTIONS = 5;
export const ASK_ACTION_BUTTONS: Record<AskActionKind, string> = { create_task: "Create task", change_task: "Make the change", send_for_check: "Send to be checked", save_business: "Save these details", build_plan: "Start making it", make_posts: "Make the posts", schedule_posts: "Put them on the schedule", repeat_plans: "Turn it on" };

export const askCardText = (c: AskCard): string => [c.title, ...c.rows.map(([k, v]) => `${k}: ${v}`)].join("\n");

/** How a card stands, as the model is told in later turns. */
export function askCardNote(status: AskActionStatus, title: string, ticketNumber: number | null, result?: string | null): string {
  if (status === "done") return `"${title}": the person pressed the button, so it is done${ticketNumber ? ` (T-${ticketNumber})` : ""}${result ? `. ${result.replace(/[[\]]/g, "")}` : ""}`;
  if (status === "running") return `"${title}": the person pressed the button and it is being done`;
  return `"${title}": ${status === "dismissed" ? "the person dismissed it" : "not pressed, so nothing was done"}`;
}

const NOTES_START = "[Cards shown with this answer:";
/** What is added to an earlier answer, for the model only, so it knows how its cards stand. */
export const askCardNotes = (notes: string[]): string => (notes.length ? `\n\n${NOTES_START} ${notes.join("; ")}]` : "");
/** Some models copy that note into what they write. The person must not see it, and it must not pass for one of ours. */
export const stripAskCardNotes = (text: string): string => text.replace(/\s*\[Cards shown with this answer:[\s\S]*?(\](?=[ \t]*(\r?\n|$))|$)/g, "");

export const askActionSchema = z.object({ actionId: z.string().uuid() }).strict();

/** Whether these words name this host itself, not one that merely looks like it ("shop.co" is not in "shop.com"). */
export const namesHost = (said: string, host: string): boolean => new RegExp(`(^|[^a-z0-9.-])(www\\.)?${host.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9-]|\\.[a-z0-9])`).test(said.toLowerCase());
