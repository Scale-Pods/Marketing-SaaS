import assert from "node:assert/strict";
import { composeDm, ingestComment, leadsCsv, matchKeyword, type CommentStore, type IncomingComment } from "../src";

// exact words, whatever the case or punctuation
assert.equal(matchKeyword("GUIDE please!!", ["guide"], false), "guide");
assert.equal(matchKeyword("Send me the… Guide.", ["guide"], false), "guide");
assert.equal(matchKeyword("guidelines are great", ["guide"], false), null, "a word inside another word does not count");
assert.equal(matchKeyword("what is the free guide about", ["free guide"], false), "free guide", "phrases match as words in order");
assert.equal(matchKeyword("guide is free", ["free guide"], false), null);
assert.equal(matchKeyword("love it", ["guide", "love"], false), "love", "the first keyword found wins");
assert.equal(matchKeyword("कीमत क्या है", ["कीमत"], false), "कीमत", "other scripts work");
assert.equal(matchKeyword("", ["guide"], true), null);
assert.equal(matchKeyword("anything", ["!!!"], true), null, "a keyword with no letters never matches");

// close matches: small typos and plurals, only when switched on, never for short words
assert.equal(matchKeyword("guied please", ["guide"], false), null);
assert.equal(matchKeyword("guied please", ["guide"], true), "guide", "swapped letters");
assert.equal(matchKeyword("guides please", ["guide"], true), "guide", "plural");
assert.equal(matchKeyword("gude please", ["guide"], true), "guide", "a missing letter");
assert.equal(matchKeyword("pink please", ["link"], true), null, "the first letter must be right");
assert.equal(matchKeyword("lunch break", ["link"], true), null);
assert.equal(matchKeyword("pie", ["pdf"], true), null, "three letters must be exact");

assert.equal(composeDm("Here you go", null), "Here you go");
assert.equal(composeDm("Here you go ", "https://example.com/a"), "Here you go\nhttps://example.com/a");

const account = { id: "acc1", org_id: "org1", provider_account_id: "me-1" };
const comment = (over: Partial<IncomingComment> = {}): IncomingComment => ({
  commentId: "c1",
  postId: "p1",
  commenterId: "u1",
  username: "priya",
  text: "guide please",
  commentedAt: "2026-12-01T10:00:00.000Z",
  fromSelf: false,
  ...over,
});

function world(opts: { automation?: boolean; ownReply?: boolean; duplicate?: boolean } = {}) {
  const recorded: { automationId: string; commentId: string; keyword: string }[] = [];
  /** Comments kept in the list without a message: no automation, or no keyword. */
  const kept: string[] = [];
  const store: CommentStore = {
    async keep(_a, c) {
      kept.push(c.commentId);
    },
    async automationFor(_a, postId) {
      return (opts.automation ?? true) && postId === "p1" ? { id: "auto1", keywords: ["guide"], closeMatches: true } : null;
    },
    async isOwnReply() {
      return opts.ownReply ?? false;
    },
    async record(automationId, c, keyword) {
      if (opts.duplicate) return null;
      recorded.push({ automationId, commentId: c.commentId, keyword });
      return "lead1";
    },
  };
  return { store, recorded, kept };
}

async function main() {
  let w = world();
  assert.equal(await ingestComment(w.store, account, comment()), "recorded");
  assert.deepEqual(w.recorded, [{ automationId: "auto1", commentId: "c1", keyword: "guide" }]);

  // our own comments never trigger anything, however they are recognised
  for (const over of [{ fromSelf: true }, { commenterId: "me-1" }]) {
    w = world();
    assert.equal(await ingestComment(w.store, account, comment(over)), "own_comment");
    assert.equal(w.recorded.length, 0);
  }
  w = world({ ownReply: true });
  assert.equal(await ingestComment(w.store, account, comment()), "own_comment", "the public reply we posted comes back as a comment");
  assert.equal(w.recorded.length, 0);
  assert.equal(w.kept.length, 0, "our own words are not a lead");
  w = world({ ownReply: true });
  await ingestComment(w.store, account, comment({ text: "nice photo" }));
  assert.equal(w.kept.length, 0, "not even when they match no keyword");

  w = world({ automation: false });
  assert.equal(await ingestComment(w.store, account, comment()), "no_automation");
  assert.deepEqual(w.kept, ["c1"], "everyone who comments is listed");
  w = world();
  assert.equal(await ingestComment(w.store, account, comment({ text: "nice photo" })), "no_match");
  assert.equal(w.recorded.length, 0, "a comment that does not match gets no message");
  assert.deepEqual(w.kept, ["c1"]);
  w = world({ duplicate: true });
  assert.equal(await ingestComment(w.store, account, comment()), "duplicate");

  // export: text that a spreadsheet would run as a formula is defused
  const csv = leadsCsv([
    { username: "=cmd", comment: 'He said "hi", twice', post: "A post", keyword: "guide", status: "failed", reason: "+1", commentedAt: "2026-12-01T10:00:00.000Z" },
  ]);
  const [head, line] = csv.split("\r\n");
  assert.equal(head, "Username,Comment,Post,Keyword,Message status,Reason,Commented at");
  assert.equal(line, `'=cmd,"He said ""hi"", twice",A post,guide,failed,'+1,2026-12-01T10:00:00.000Z`);

  console.log("✓ automations tests PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
