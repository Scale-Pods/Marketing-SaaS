/**
 * Comment-to-DM rules shared by the web app (webhook, "would this trigger?" box) and the worker
 * ("Sync comments now"). Comment text is data from strangers: it is only compared and stored, never run.
 */

const words = (text: string): string[] =>
  text
    .normalize("NFKC")
    .toLowerCase()
    // everything that is not a letter, a mark (needed by many scripts) or a number separates words
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/** At most one letter added, removed, changed, or two neighbours swapped. */
function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  return longer.slice(i + 1) === shorter.slice(i);
}

const sameWord = (said: string, wanted: string, close: boolean) =>
  said === wanted || (close && wanted.length >= 4 && said[0] === wanted[0] && oneEditApart(said, wanted));

/**
 * The first keyword the comment contains, as whole words in order, or null. "Close matches" forgives one
 * typo or a plural in words of four letters or more whose first letter is right.
 */
export function matchKeyword(text: string, keywords: readonly string[], closeMatches: boolean): string | null {
  const said = words(text);
  for (const keyword of keywords) {
    const wanted = words(keyword);
    if (wanted.length === 0) continue;
    for (let at = 0; at + wanted.length <= said.length; at++) {
      if (wanted.every((w, i) => sameWord(said[at + i]!, w, closeMatches))) return keyword;
    }
  }
  return null;
}

/** The longest private message Instagram takes, link included. */
export const DM_MAX_LENGTH = 1000;

/** The private message as it is sent: the text, then the link on its own line. */
export function composeDm(message: string, linkUrl: string | null): string {
  return linkUrl ? `${message.trim()}\n${linkUrl}` : message.trim();
}

export interface IncomingComment {
  commentId: string;
  /** The platform's id of the post that was commented on. */
  postId: string;
  commenterId: string;
  username: string;
  text: string;
  commentedAt: string;
  /** Written by the connected account itself. */
  fromSelf: boolean;
}

export interface CommentAccount {
  id: string;
  org_id: string;
  provider_account_id: string;
}

export interface CommentStore {
  /** The switched-on automation for this post of this channel. */
  automationFor(account: CommentAccount, providerPostId: string): Promise<{ id: string; keywords: string[]; closeMatches: boolean } | null>;
  /** Is this comment one of the public replies we posted ourselves? */
  isOwnReply(account: CommentAccount, commentId: string): Promise<boolean>;
  /** Claim the comment and create the lead. null when this comment was already handled. */
  record(automationId: string, comment: IncomingComment, keyword: string): Promise<string | null>;
  /** List a comment that gets no message. Only on posts published from here; once per comment. */
  keep(account: CommentAccount, comment: IncomingComment): Promise<void>;
}

export type IngestResult = "own_comment" | "no_automation" | "no_match" | "recorded" | "duplicate";

/**
 * The one door every comment goes through, whether a webhook delivered it or a sync read it.
 * Nothing is sent here: a recorded lead is picked up by the worker.
 */
export async function ingestComment(store: CommentStore, account: CommentAccount, comment: IncomingComment): Promise<IngestResult> {
  if (comment.fromSelf || comment.commenterId === account.provider_account_id) return "own_comment";
  if (await store.isOwnReply(account, comment.commentId)) return "own_comment";
  const automation = await store.automationFor(account, comment.postId);
  const keyword = automation ? matchKeyword(comment.text, automation.keywords, automation.closeMatches) : null;
  // Everyone who comments is a lead; only a match gets a message.
  if (!automation || !keyword) {
    await store.keep(account, comment);
    return automation ? "no_match" : "no_automation";
  }
  return (await store.record(automation.id, comment, keyword)) ? "recorded" : "duplicate";
}

export interface LeadExportRow {
  username: string;
  comment: string;
  post: string;
  keyword: string;
  status: string;
  reason: string;
  commentedAt: string;
}

/** A cell a spreadsheet cannot run as a formula, quoted when it needs to be. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function leadsCsv(rows: readonly LeadExportRow[]): string {
  const head = ["Username", "Comment", "Post", "Keyword", "Message status", "Reason", "Commented at"];
  const lines = rows.map((r) => [r.username, r.comment, r.post, r.keyword, r.status, r.reason, r.commentedAt].map(cell).join(","));
  return [head.join(","), ...lines].join("\r\n");
}
