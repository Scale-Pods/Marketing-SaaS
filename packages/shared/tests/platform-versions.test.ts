import assert from "node:assert/strict";
import { HASHTAG, cleanHashtag, editVersions, fitWords, fullCaption, otherPlatforms, platformBlock, shapeFor, versionShape, type PlatformVersion } from "../src/platform-versions";
import { PLATFORM_LIMITS, validatePostContent } from "../src/publishing";
import { STUDIO_PLATFORMS, STUDIO_RATIOS, RATIO_VALUE } from "../src/studio";

// ---- who can take it: the same answer as the check at publishing time ----
assert.match(platformBlock("youtube", "picture")!, /videos only/);
assert.match(platformBlock("x", "slides", 6)!, /at most 4/);
assert.equal(platformBlock("x", "slides", 4), null);
assert.match(platformBlock("linkedin", "slides", 10)!, /at most 9/);
for (const p of STUDIO_PLATFORMS) {
  assert.equal(platformBlock(p, "video"), null);
  for (const n of [1, 3, 4, 5, 8, 9, 10]) assert.equal(platformBlock(p, "slides", n) === null, validatePostContent(p, "Hello", Array(n).fill("image")).ok, `${p} ${n}`);
}

// ---- one picture for all: drawn so that it can be cut ----
assert.equal(shapeFor(["x"]), "16:9");
assert.equal(shapeFor(["linkedin", "instagram"]), "4:5");
assert.equal(shapeFor(["linkedin", "x"]), "1:1");
assert.equal(versionShape("linkedin", "4:5", false), "1:1");
assert.equal(versionShape("x", "4:5", false), "1:1", "a wide cut would lose half the picture");
assert.equal(versionShape("x", "3:2", false), "16:9");
assert.equal(versionShape("facebook", "16:9", false), "16:9", "left whole");
assert.equal(versionShape("linkedin", "4:5", true), "4:5", "a poster is never cut through its words");
for (const words of [true, false]) for (const r of STUDIO_RATIOS) assert.ok(RATIO_VALUE[versionShape("instagram", r, words)] >= 0.8, `Instagram takes ${r}`);

// ---- the words ----
assert.equal(fullCaption({ hook: "Hi", body: "There.", cta: "Call us", hashtags: ["#a", "#b"] }), "Hi\n\nThere.\n\nCall us\n\n#a #b");
assert.equal(fullCaption({ hook: "Hi", body: "Hi there. Call us today.", cta: "Call us" }), "Hi there. Call us today.", "nothing twice");
assert.equal(fullCaption({}), "");

const long = { hook: "Your follow-ups can run themselves", body: "Most small teams still chase every lead by hand. It eats the morning. It also means that someone is always forgotten. Let the system send the second message, and the third. You only step in when a person answers. That is the part that needs you.", cta: "Book a free audit", hashtags: ["#one", "#two", "#three", "#four"] };
const x = fitWords(long, "x");
assert.ok(fullCaption(x).length <= 280, String(fullCaption(x).length));
assert.equal(x.hook, long.hook);
assert.ok(long.body.startsWith(x.body!) && /[.!?]$/.test(x.body!), `whole sentences stay: ${x.body}`);
assert.deepEqual(fitWords(long, "linkedin"), { ...long, hashtags: ["#one", "#two", "#three"] }, "what fits is left alone");
for (const p of STUDIO_PLATFORMS) {
  for (const w of [{ body: "word ".repeat(20_000) }, { hook: "h".repeat(300), body: "b".repeat(90_000), cta: "c".repeat(300), hashtags: ["#" + "t".repeat(60)] }, { hook: "word ".repeat(60), body: "" }, {}]) {
    const caption = fullCaption(fitWords(w, p));
    assert.ok(caption.length <= PLATFORM_LIMITS[p].captionMax, `${p} ${caption.length}`);
    if (p === "youtube") assert.ok(caption.split("\n")[0]!.length <= 100, "a YouTube title fits");
  }
}

// ---- which platforms, and edits ----
assert.deepEqual(otherPlatforms("linkedin", ["x", "linkedin", "instagram", "x", "myspace"]), ["instagram", "x"]);
const versions: PlatformVersion[] = [{ platform: "linkedin", aspect_ratio: "1:1", hook: "A", body: "B", hashtags: ["#c"], cta: "D", content_item_id: "item" }, { platform: "x", body: "X" }];
assert.deepEqual(editVersions(versions, [{ platform: "linkedin", body: "New", cta: "", content_item_id: "another", aspect_ratio: "9:16" }]), [{ ...versions[0], body: "New", cta: "" }, versions[1]], "only words change, never the saved post or its shape");
assert.throws(() => editVersions(versions, [{ platform: "facebook", body: "x" }]), /no version for Facebook/);

// a hashtag keeps the vowel signs of languages that have them, and is still one plain word
assert.equal(cleanHashtag("#रविवार की कॉफी"), "#रविवारकीकॉफी");
assert.equal(cleanHashtag("##Sunday bread!"), "#Sundaybread");
assert.equal(cleanHashtag("# <b>"), "#b");
assert.equal(cleanHashtag("#!?"), "");
for (const t of ["#रविवार", "#काफ़ी_2", "#Café", "#தமிழ்"]) assert.match(t, HASHTAG);
for (const t of ["रविवार", "#two words", "#a#b", "#", "#x<y"]) assert.doesNotMatch(t, HASHTAG);

console.log("platform versions: ok");
