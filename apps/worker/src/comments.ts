import { AppError, composeDm, ingestComment, type CommentStore } from "@growth-os/shared";
import { SocialError, type SocialPlatform, type SocialProvider } from "@growth-os/social";
import type { Handler, Logger } from "./runner";

export interface CommentsAccount {
  id: string;
  org_id: string;
  provider: string;
  provider_account_id: string;
  platform: string;
  status: string;
}

export interface SendContext {
  lead: { id: string; org_id: string; provider_comment_id: string; dm_status: string };
  automation: { message: string; link_url: string | null; public_reply: string | null; enabled: boolean; paused_reason: string | null } | null;
  account: CommentsAccount;
  orgActive: boolean;
}

export interface SyncContext {
  automation: { id: string; provider_post_id: string; running: boolean; enabled: boolean };
  account: CommentsAccount;
  orgActive: boolean;
}

export interface LeadOutcome {
  outcome: "sent" | "failed" | "retry";
  messageId?: string | null;
  error?: string | null;
  retrySeconds?: number | null;
}

export interface CommentsStore {
  loadSend(leadId: string): Promise<SendContext | null>;
  finishLead(leadId: string, result: LeadOutcome): Promise<void>;
  savePublicReply(leadId: string, status: "sent" | "failed", replyId: string | null): Promise<void>;
  flagReconnect(accountId: string): Promise<void>;
  loadSync(automationId: string): Promise<SyncContext | null>;
  /** Close the running sync. A failure carries the reason a customer can read. */
  finishSync(automationId: string, error: string | null): Promise<void>;
}

const RETRY_SECONDS: Record<string, number> = { PROVIDER_DOWN: 300, RATE_LIMITED: 900 };

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Record the outcome, trying again if the database hiccups: the message must not be forgotten. */
async function record(store: CommentsStore, leadId: string, result: LeadOutcome): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await store.finishLead(leadId, result);
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}

/**
 * Send the private message for one claimed lead (`claim_pending_leads`). It is marked sent only after the
 * provider confirms. The lead id is the idempotency key, so a retry cannot message the person twice.
 */
export async function sendLeadDm(d: { store: CommentsStore; provider: SocialProvider; log: Logger }, leadId: string): Promise<void> {
  const found = await d.store.loadSend(leadId);
  if (!found || found.lead.dm_status !== "sending") return;
  const { lead, automation, account, orgActive } = found;
  const ids = { lead_id: lead.id, org_id: lead.org_id, account_id: account.id };

  const refuse = !orgActive
    ? "This workspace is not active."
    : account.status !== "active"
      ? "Reconnect this channel, then retry."
      : account.provider !== d.provider.name
        ? "This channel was connected through a different publishing service. Reconnect it."
        : null;
  if (refuse) return record(d.store, lead.id, { outcome: "failed", error: refuse });
  if (!automation || !automation.enabled || automation.paused_reason) {
    // switched off or paused since the claim: wait, it is claimed again once it is back on
    return record(d.store, lead.id, { outcome: "retry", error: "The automation is switched off.", retrySeconds: 600 });
  }

  const target = { socialAccountId: account.id, providerAccountId: account.provider_account_id, platform: account.platform as SocialPlatform, commentId: lead.provider_comment_id };
  let messageId: string;
  try {
    ({ messageId } = await d.provider.sendDm({ ...target, idempotencyKey: lead.id, message: composeDm(automation.message, automation.link_url) }));
  } catch (e) {
    d.log.error("could not send a private message", { ...ids, error: text(e) });
    const code = e instanceof SocialError ? e.code : "UNKNOWN";
    if (code === "AUTH_EXPIRED") await d.store.flagReconnect(account.id);
    const error = e instanceof SocialError ? e.message : "The message could not be sent. Check the inbox before you retry.";
    const retrySeconds = RETRY_SECONDS[code];
    return record(d.store, lead.id, retrySeconds ? { outcome: "retry", error, retrySeconds } : { outcome: "failed", error });
  }
  await record(d.store, lead.id, { outcome: "sent", messageId });

  if (!automation.public_reply) return;
  // best effort: a failed reply is recorded on the lead and does not undo the message
  try {
    const { replyId } = await d.provider.replyToComment({ ...target, idempotencyKey: `${lead.id}:reply`, message: automation.public_reply });
    await d.store.savePublicReply(lead.id, "sent", replyId);
  } catch (e) {
    d.log.error("could not post the public reply", { ...ids, error: text(e) });
    await d.store.savePublicReply(lead.id, "failed", null);
  }
}

/**
 * "Sync comments now" for one claimed automation: read the post's comments and put each through the same
 * door a webhook uses. Every path ends in `finishSync`.
 */
export async function syncAutomationComments(
  d: { store: CommentsStore; comments: CommentStore; provider: SocialProvider; log: Logger },
  automationId: string,
): Promise<void> {
  const found = await d.store.loadSync(automationId);
  if (!found || !found.automation.running) return;
  const { automation, account, orgActive } = found;
  const ids = { automation_id: automation.id, org_id: account.org_id, account_id: account.id };

  const refuse = !orgActive
    ? "This workspace is not active."
    : account.status !== "active"
      ? "Reconnect this channel to sync its comments."
      : account.provider !== d.provider.name
        ? "This channel was connected through a different publishing service. Reconnect it."
        : null;
  if (refuse) return d.store.finishSync(automation.id, refuse);

  try {
    const found = await d.provider.listComments({
      socialAccountId: account.id,
      providerAccountId: account.provider_account_id,
      providerPostId: automation.provider_post_id,
      platform: account.platform as SocialPlatform,
    });
    for (const c of found) {
      await ingestComment(d.comments, account, { ...c, postId: automation.provider_post_id });
    }
    await d.store.finishSync(automation.id, null);
  } catch (e) {
    d.log.error("comment sync failed", { ...ids, error: text(e) });
    if (e instanceof SocialError && e.code === "AUTH_EXPIRED") await d.store.flagReconnect(account.id);
    await d.store.finishSync(automation.id, e instanceof SocialError ? e.message : "The comments could not be read. Try again.");
  }
}

/** What "Sync comments now" needs: the brand's recent Instagram posts. */
export interface ReadStore {
  postsToRead(orgId: string, brandId: string): Promise<{ orgActive: boolean; posts: { account: CommentsAccount; providerPostId: string }[] }>;
  flagReconnect(accountId: string): Promise<void>;
}

/**
 * comments.read: every recent post of the brand, with or without an automation, so that everyone who commented is
 * listed. Each comment goes through the same door as a webhook. Safe to run again: a comment is stored once.
 */
export function commentsReadHandler(d: { store: ReadStore; comments: CommentStore; provider: SocialProvider; log: Logger }): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const { orgActive, posts } = await d.store.postsToRead(job.org_id, job.brand_id);
    if (!orgActive) throw new AppError("VALIDATION_ERROR", "This workspace is not active.", 400);
    const usable = posts.filter((p) => p.account.status === "active" && p.account.provider === d.provider.name);
    if (usable.length === 0) {
      throw new AppError("VALIDATION_ERROR", "Publish a post to Instagram from here first. Comments are read on posts from the last 30 days.", 400);
    }

    let found = 0;
    for (const [n, post] of usable.entries()) {
      await heartbeat({ percent: Math.round((n / usable.length) * 100), label: `Reading post ${n + 1} of ${usable.length}` });
      let list;
      try {
        list = await d.provider.listComments({
          socialAccountId: post.account.id,
          providerAccountId: post.account.provider_account_id,
          providerPostId: post.providerPostId,
          platform: post.account.platform as SocialPlatform,
        });
      } catch (e) {
        d.log.error("could not read comments", { org_id: job.org_id, account_id: post.account.id, error: text(e) });
        if (!(e instanceof SocialError)) throw e;
        if (e.code === "AUTH_EXPIRED") await d.store.flagReconnect(post.account.id);
        // The same login is used for every post, so the next one would fail the same way.
        throw new AppError(e.code === "AUTH_EXPIRED" || e.code === "PLATFORM_REJECTED" ? "VALIDATION_ERROR" : "PROVIDER_ERROR", e.message, e.code === "AUTH_EXPIRED" || e.code === "PLATFORM_REJECTED" ? 400 : 502);
      }
      for (const c of list) {
        await ingestComment(d.comments, post.account, { ...c, postId: post.providerPostId });
        if (!c.fromSelf && c.commenterId !== post.account.provider_account_id) found++;
      }
    }
    return { output: { posts: usable.length, comments: found } };
  };
}
