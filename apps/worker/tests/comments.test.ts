import assert from "node:assert/strict";
import { FakeSocialProvider, socialError } from "@growth-os/social";
import type { CommentStore, IncomingComment } from "@growth-os/shared";
import { commentsReadHandler, sendLeadDm, syncAutomationComments, type CommentsStore, type ReadStore, type SendContext, type SyncContext } from "../src/comments";

const errors: string[] = [];
const log = { info() {}, warn() {}, error(m: string) { errors.push(m); } };

const account = { id: "acc1", org_id: "org1", provider: "fake", provider_account_id: "ok-1", platform: "instagram", status: "active" };
const send = (over: Partial<{ message: string; link: string | null; reply: string | null; enabled: boolean; paused: string | null; status: string; account: typeof account; orgActive: boolean }> = {}): SendContext => ({
  lead: { id: "lead1", org_id: "org1", provider_comment_id: "c1", dm_status: over.status ?? "sending" },
  automation: { message: over.message ?? "Here is the guide", link_url: over.link ?? null, public_reply: over.reply ?? null, enabled: over.enabled ?? true, paused_reason: over.paused ?? null },
  account: over.account ?? account,
  orgActive: over.orgActive ?? true,
});

function world(opts: { send?: SendContext | null; sync?: SyncContext | null; finishFails?: number } = {}) {
  const finished: { outcome: string; messageId?: string | null; error?: string | null; retrySeconds?: number | null }[] = [];
  const replies: { status: string; id: string | null }[] = [];
  const reconnect: string[] = [];
  const syncs: (string | null)[] = [];
  let finishFails = opts.finishFails ?? 0;
  const store: CommentsStore = {
    async loadSend() {
      return opts.send === undefined ? send() : opts.send;
    },
    async finishLead(_id, r) {
      if (finishFails > 0) {
        finishFails--;
        throw new Error("database is away");
      }
      finished.push(r);
    },
    async savePublicReply(_id, status, id) {
      replies.push({ status, id });
    },
    async flagReconnect(id) {
      reconnect.push(id);
    },
    async loadSync() {
      return opts.sync === undefined ? { automation: { id: "auto1", provider_post_id: "fake_abc", running: true, enabled: true }, account, orgActive: true } : opts.sync;
    },
    async finishSync(_id, error) {
      syncs.push(error);
    },
  };
  return { store, finished, replies, reconnect, syncs };
}

async function main() {
  // a good send: marked sent only after the provider answered, with its message id
  let w = world({ send: send({ link: "https://example.com/g" }) });
  let provider = new FakeSocialProvider();
  const messages: string[] = [];
  const original = provider.sendDm.bind(provider);
  provider.sendDm = async (a) => {
    messages.push(a.message);
    assert.equal(w.finished.length, 0, "nothing is recorded before the provider answers");
    return original(a);
  };
  await sendLeadDm({ store: w.store, provider, log }, "lead1");
  assert.deepEqual(messages, ["Here is the guide\nhttps://example.com/g"]);
  assert.equal(w.finished.length, 1);
  assert.equal(w.finished[0]!.outcome, "sent");
  assert.ok(w.finished[0]!.messageId);
  assert.equal(w.replies.length, 0, "no public reply was asked for");

  // refused by the platform: failed with the reason, never sent
  w = world({ send: send({ message: "x [fail:PLATFORM_REJECTED]", reply: "Sent you a DM" }) });
  await sendLeadDm({ store: w.store, provider: new FakeSocialProvider(), log }, "lead1");
  assert.equal(w.finished[0]!.outcome, "failed");
  assert.match(w.finished[0]!.error!, /rejected/i);
  assert.equal(w.replies.length, 0, "no public reply for a message that did not go");

  // temporary trouble waits and tries again
  for (const [code, seconds] of [["PROVIDER_DOWN", 300], ["RATE_LIMITED", 900]] as const) {
    w = world({ send: send({ message: `x [fail:${code}]` }) });
    await sendLeadDm({ store: w.store, provider: new FakeSocialProvider(), log }, "lead1");
    assert.equal(w.finished[0]!.outcome, "retry");
    assert.equal(w.finished[0]!.retrySeconds, seconds);
  }

  // an expired login also flags the channel
  w = world({ send: send({ account: { ...account, provider_account_id: "expired-1" } }) });
  await sendLeadDm({ store: w.store, provider: new FakeSocialProvider(), log }, "lead1");
  assert.equal(w.finished[0]!.outcome, "failed");
  assert.deepEqual(w.reconnect, ["acc1"]);

  // public reply: after the message, best effort, and its own result is recorded
  w = world({ send: send({ reply: "Sent you a DM" }) });
  await sendLeadDm({ store: w.store, provider: new FakeSocialProvider(), log }, "lead1");
  assert.equal(w.finished[0]!.outcome, "sent");
  assert.equal(w.replies[0]!.status, "sent");
  w = world({ send: send({ reply: "Sent you a DM" }) });
  provider = new FakeSocialProvider();
  provider.replyToComment = async () => {
    throw socialError("PLATFORM_REJECTED");
  };
  await sendLeadDm({ store: w.store, provider, log }, "lead1");
  assert.equal(w.finished[0]!.outcome, "sent", "a failed public reply does not undo the message");
  assert.deepEqual(w.replies, [{ status: "failed", id: null }]);

  // the database hiccups after the send: recording is tried again, the message is not sent twice
  w = world({ finishFails: 1 });
  provider = new FakeSocialProvider();
  await sendLeadDm({ store: w.store, provider, log }, "lead1");
  assert.equal(provider.dmCount, 1);
  assert.equal(w.finished[0]!.outcome, "sent");

  // nothing is sent unless the lead was claimed
  for (const ctx of [null, send({ status: "pending" }), send({ status: "sent" })]) {
    w = world({ send: ctx });
    provider = new FakeSocialProvider();
    await sendLeadDm({ store: w.store, provider, log }, "lead1");
    assert.equal(provider.dmCount, 0);
    assert.equal(w.finished.length, 0);
  }
  // things that changed since the claim: put back to wait, or failed with a reason
  for (const [ctx, outcome] of [
    [send({ enabled: false }), "retry"],
    [send({ paused: "Reconnect this channel to start sending again." }), "retry"],
    [send({ account: { ...account, status: "needs_reconnect" } }), "failed"],
    [send({ orgActive: false }), "failed"],
    [send({ account: { ...account, provider: "other" } }), "failed"],
  ] as const) {
    w = world({ send: ctx });
    provider = new FakeSocialProvider();
    await sendLeadDm({ store: w.store, provider, log }, "lead1");
    assert.equal(provider.dmCount, 0);
    assert.equal(w.finished[0]!.outcome, outcome);
    assert.ok(w.finished[0]!.error);
  }

  // "Sync comments now": every comment goes through the same door as a webhook
  const seen: IncomingComment[] = [];
  const comments: CommentStore = {
    async keep() {},
    async automationFor() {
      return { id: "auto1", keywords: ["guide"], closeMatches: false };
    },
    async isOwnReply() {
      return false;
    },
    async record(_a, c) {
      seen.push(c);
      return "lead";
    },
  };
  w = world();
  await syncAutomationComments({ store: w.store, comments, provider: new FakeSocialProvider(), log }, "auto1");
  assert.ok(seen.length >= 1 && seen.every((c) => !c.fromSelf && c.postId === "fake_abc"));
  assert.deepEqual(w.syncs, [null]);

  w = world({ sync: { automation: { id: "auto1", provider_post_id: "fake_abc", running: true, enabled: true }, account: { ...account, provider_account_id: "expired-1" }, orgActive: true } });
  await syncAutomationComments({ store: w.store, comments, provider: new FakeSocialProvider(), log }, "auto1");
  assert.match(w.syncs[0]!, /expired/i);
  assert.deepEqual(w.reconnect, ["acc1"]);

  w = world();
  await syncAutomationComments({ store: w.store, comments: { ...comments, async record() { throw new Error("database is away"); } }, provider: new FakeSocialProvider(), log }, "auto1");
  assert.match(w.syncs[0]!, /could not be read/i, "a failed sync always says so");

  w = world({ sync: { automation: { id: "auto1", provider_post_id: "fake_abc", running: false, enabled: true }, account, orgActive: true } });
  await syncAutomationComments({ store: w.store, comments, provider: new FakeSocialProvider(), log }, "auto1");
  assert.equal(w.syncs.length, 0, "only a claimed sync runs");

  // "Sync comments now": every recent post of the brand's Instagram, with or without an automation
  const read: string[] = [];
  const all: CommentStore = { async automationFor() { return null; }, async isOwnReply() { return false; }, async record() { return null; }, async keep(_a, c) { read.push(`${c.postId}:${c.username}`); } };
  const posts = (list: { account: typeof account; providerPostId: string }[], orgActive = true): ReadStore => ({
    async postsToRead() { return { orgActive, posts: list }; },
    async flagReconnect() {},
  });
  const job = { id: "j1", org_id: "org1", brand_id: "brand1", created_by: null, input_ref: {} };
  const runRead = (store: ReadStore) => commentsReadHandler({ store, comments: all, provider: new FakeSocialProvider(), log })({ job, heartbeat: async () => {} } as never);
  const done = await runRead(posts([{ account, providerPostId: "post-a" }, { account, providerPostId: "post-b" }]));
  assert.deepEqual(done?.output, { posts: 2, comments: 6 }, "three people on each post; our own comment is not counted");
  assert.equal(read.filter((r) => r.startsWith("post-a:")).length, 3);
  await assert.rejects(runRead(posts([])), /publish a post/i);
  await assert.rejects(runRead(posts([{ account: { ...account, provider_account_id: "expired-1" }, providerPostId: "p" }])), /expired/i);
  await assert.rejects(runRead(posts([{ account, providerPostId: "p" }], false)), /not active/i);

  console.log("✓ comment automation tests PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
