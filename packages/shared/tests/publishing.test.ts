import assert from "node:assert/strict";
import { PLATFORM_LIMITS, platformSummary, validatePostContent, postPayloadSchema, QUEUE_NAMES, SOCIAL_PLATFORM_LIST } from "../src";
import { newConnectState, hashConnectState } from "../src/connect-state";

const ok = (r: { ok: boolean }) => r.ok === true;

// limits match what the platforms allow
assert.equal(PLATFORM_LIMITS.instagram.captionMax, 2200);
assert.equal(PLATFORM_LIMITS.linkedin.captionMax, 3000);
assert.equal(PLATFORM_LIMITS.x.captionMax, 280);
assert.equal(PLATFORM_LIMITS.facebook.captionMax, 63206);
assert.equal(PLATFORM_LIMITS.youtube.captionMax, 5000);
for (const p of SOCIAL_PLATFORM_LIST) assert.ok(PLATFORM_LIMITS[p], `limits for ${p}`);

// text rules
assert.ok(ok(validatePostContent("linkedin", "Hello", [])));
assert.ok(ok(validatePostContent("x", "a".repeat(280), [])));
const tooLong = validatePostContent("x", "a".repeat(281), []);
assert.equal(tooLong.ok, false);
assert.match((tooLong as { message: string }).message, /280/);
assert.equal((tooLong as { code: string }).code, "PLATFORM_REJECTED");
assert.equal(validatePostContent("linkedin", "   ", []).ok, false, "empty post");

// Instagram needs media
const igText = validatePostContent("instagram", "caption only", []);
assert.equal(igText.ok, false);
assert.equal((igText as { code: string }).code, "MEDIA_INVALID");
assert.ok(ok(validatePostContent("instagram", "with photo", ["image"])));
assert.ok(ok(validatePostContent("instagram", "carousel", ["image", "image", "image"])));
assert.equal(validatePostContent("instagram", "too many", Array(11).fill("image")).ok, false);
assert.equal(validatePostContent("instagram", "pdf not allowed", ["pdf"]).ok, false);

// YouTube needs exactly one video
assert.equal(validatePostContent("youtube", "title", []).ok, false);
assert.equal(validatePostContent("youtube", "title", ["image"]).ok, false);
assert.ok(ok(validatePostContent("youtube", "title", ["video"])));
assert.equal(validatePostContent("youtube", "title", ["video", "video"]).ok, false);

// LinkedIn can carry a PDF document
assert.ok(ok(validatePostContent("linkedin_page", "see attached", ["pdf"])));
// media-only posts are fine where the platform allows (Instagram photo without caption)
assert.ok(ok(validatePostContent("instagram", "", ["image"])));

// queue payload carries only the post id
const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
assert.deepEqual(postPayloadSchema.parse({ postId: id, org_id: "evil", caption: "x" }), { postId: id });
assert.ok(!postPayloadSchema.safeParse({ postId: "nope" }).success);
assert.equal(QUEUE_NAMES.PUBLISH_POST, "publish.post");

// connect state: random, long, only the hash is stored, hashing is deterministic
const a = newConnectState();
const b = newConnectState();
assert.notEqual(a, b);
assert.ok(a.length >= 43, "at least 256 bits");
assert.match(a, /^[A-Za-z0-9_-]+$/, "safe in a URL");
assert.match(hashConnectState(a), /^[0-9a-f]{64}$/);
assert.equal(hashConnectState(a), hashConnectState(a));
assert.notEqual(hashConnectState(a), hashConnectState(b));
assert.notEqual(hashConnectState(a), a, "the stored value is not the secret");

const message = (r: { ok: boolean }) => (r as { message?: string }).message ?? "";

// a video or a PDF goes on its own where the platform cannot mix files: say so before scheduling, not after it fails
for (const p of ["facebook", "linkedin", "linkedin_page", "x"] as const) {
  const mixed = validatePostContent(p, "hello", ["video", "image"]);
  assert.equal(mixed.ok, false, `${p}: video with an image`);
  assert.equal((mixed as { code: string }).code, "MEDIA_INVALID");
  assert.equal(validatePostContent(p, "hello", ["video", "video"]).ok, false, `${p}: two videos`);
  assert.ok(ok(validatePostContent(p, "hello", ["video"])), `${p}: one video`);
  assert.ok(ok(validatePostContent(p, "hello", ["image", "image"])), `${p}: two images`);
}
assert.equal(validatePostContent("linkedin", "hello", ["pdf", "image"]).ok, false, "a PDF goes on its own");
assert.equal(validatePostContent("linkedin", "hello", ["pdf", "pdf"]).ok, false, "one PDF per post");
assert.ok(ok(validatePostContent("instagram", "mixed carousel", ["image", "video"])), "Instagram carousels may mix");
assert.ok(ok(validatePostContent("x", "", ["image", "image", "image", "image"])));
assert.equal(validatePostContent("x", "", Array(5).fill("image")).ok, false);

// Instagram Stories hold one picture or one video
const story = { placement: "story" };
assert.ok(ok(validatePostContent("instagram", "", ["image"], story)));
assert.ok(ok(validatePostContent("instagram", "", ["video"], story)));
const two = validatePostContent("instagram", "", ["image", "image"], story);
assert.equal(two.ok, false);
assert.match(message(two), /Story/);
assert.equal(validatePostContent("instagram", "text", [], story).ok, false);
assert.ok(ok(validatePostContent("facebook", "hello", ["image", "image"], story)), "the choice only concerns Instagram");

// YouTube: the first line is the title, the whole text is the description
assert.ok(ok(validatePostContent("youtube", `Short title\n${"d".repeat(400)}`, ["video"])));
const longTitle = validatePostContent("youtube", "t".repeat(101), ["video"]);
assert.equal(longTitle.ok, false);
assert.match(message(longTitle), /first line/);
assert.equal(validatePostContent("youtube", `T\n${"d".repeat(5000)}`, ["video"]).ok, false, "description limit");

// the one-line summary on the Channels screen comes from the same rules
assert.equal(platformSummary("instagram"), "Needs pictures, video (up to 10 files) · text up to 2,200 characters");
assert.equal(platformSummary("youtube"), "Needs video (one file) · text up to 5,000 characters");
assert.ok(platformSummary("x").startsWith("Takes ") && platformSummary("x").endsWith("280 characters"));
for (const p of SOCIAL_PLATFORM_LIST) assert.ok(platformSummary(p).length > 0, p);

process.stdout.write("✓ publishing tests PASSED\n");
