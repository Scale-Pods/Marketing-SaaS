import assert from "node:assert/strict";
import { CHANGE_LIMITS, bringBack, keepPictures, keepSaved, remember, type EarlierWords, type WordsNow } from "../src/post-change";

const now: WordsNow = { copy: { hook: "New", body: "New body", hashtags: ["#new"] }, versions: [{ platform: "x", aspect_ratio: "1:1", body: "new x", content_item_id: "saved-x" }] };

// the newest is last, and only so many are kept
let history: EarlierWords[] = [];
for (let i = 0; i < CHANGE_LIMITS.history + 3; i++) history = remember(history, { copy: { body: `v${i}` }, versions: [] }, `note ${i}`, "t");
assert.equal(history.length, CHANGE_LIMITS.history);
assert.equal(history[0]!.copy.body, "v3");
assert.equal(history.at(-1)!.note, `note ${CHANGE_LIMITS.history + 2}`);
assert.equal(remember([], now, "x".repeat(900), "t")[0]!.note.length, CHANGE_LIMITS.noteChars);

// words change, the platform's shape and saved post do not
assert.deepEqual(keepSaved([{ platform: "x", body: "old x", content_item_id: "other" }, { platform: "facebook", body: "gone" }], now.versions), [{ platform: "x", aspect_ratio: "1:1", body: "old x", content_item_id: "saved-x", hook: undefined, cta: undefined, hashtags: undefined }]);

// bringing one back keeps what was there
const back = bringBack([{ copy: { body: "first" }, versions: [{ platform: "x", body: "first x" }], note: "Shorter", at: "t" }], now, 0, "t2")!;
assert.equal(back.words.copy.body, "first");
assert.equal(back.words.versions[0]!.body, "first x");
assert.equal(back.words.versions[0]!.content_item_id, "saved-x");
assert.equal(back.history.length, 1);
assert.equal(back.history[0]!.copy.body, "New body");
assert.equal(bringBack([], now, 0, "t"), null);

// earlier pictures stay, newest last
assert.deepEqual(keepPictures([1, 2], [3]), [1, 2, 3]);
const full = Array.from({ length: CHANGE_LIMITS.pictures }, (_, i) => i);
assert.deepEqual(keepPictures(full, [100]), [...full.slice(1), 100]);

console.log("post-change: all tests passed");
