// What Ask AI may suggest. A suggestion is a card; the database does it only when its person presses the button
// (ai_chat_action_confirm). Nothing here finishes, approves, publishes or deletes.
import { z } from "zod";

export const ASK_ACTION_KINDS = ["create_task", "change_task", "send_for_check"] as const;
export type AskActionKind = (typeof ASK_ACTION_KINDS)[number];
export type AskActionStatus = "pending" | "done" | "dismissed";

/** What the card says, in words. */
export interface AskCard {
  title: string;
  rows: [string, string][];
}

export interface AskProposal {
  kind: AskActionKind;
  /** What pressing the button will do. */
  params: Record<string, unknown>;
  show: AskCard;
}

export const MAX_ASK_ACTIONS = 5;
export const ASK_ACTION_BUTTONS: Record<AskActionKind, string> = { create_task: "Create task", change_task: "Make the change", send_for_check: "Send to be checked" };

export const askCardText = (c: AskCard): string => [c.title, ...c.rows.map(([k, v]) => `${k}: ${v}`)].join("\n");

/** How a card stands, as the model is told in later turns. */
export function askCardNote(status: AskActionStatus, title: string, ticketNumber: number | null): string {
  if (status === "done") return `"${title}": the person pressed the button, so it is done${ticketNumber ? ` (T-${ticketNumber})` : ""}`;
  return `"${title}": ${status === "dismissed" ? "the person dismissed it" : "not pressed, so nothing was done"}`;
}

const NOTES_START = "[Cards shown with this answer:";
/** What is added to an earlier answer, for the model only, so it knows how its cards stand. */
export const askCardNotes = (notes: string[]): string => (notes.length ? `\n\n${NOTES_START} ${notes.join("; ")}]` : "");
/** Some models copy that note into what they write. The person must not see it, and it must not pass for one of ours. */
export const stripAskCardNotes = (text: string): string => text.replace(/\s*\[Cards shown with this answer:[\s\S]*?(\](?=[ \t]*(\r?\n|$))|$)/g, "");

export const askActionSchema = z.object({ actionId: z.string().uuid() }).strict();
