import assert from "node:assert/strict";
import { BRAND_LOOK_ID, CREATE_PLATFORMS, answerNote, createAskSchema, createFormats, createPickSchema, ideasCredits, mostSlides, ownWords } from "../src/create";
import { canOpenScreen } from "../src/manual";

const id = "11111111-1111-4111-8111-111111111111";

// ---- what may be asked ----
assert.deepEqual([...CREATE_PLATFORMS].sort(), ["facebook", "instagram", "linkedin", "x"]);
const ok = createAskSchema.parse({ brandId: id, ask: " We open on Sundays ", platforms: ["instagram", "x"] });
assert.equal(ok.ask, "We open on Sundays");
assert.equal(ok.styleId, BRAND_LOOK_ID);
assert.deepEqual(ok.source, { kind: "topic" });
const refused = (v: object) => {
  const r = createAskSchema.safeParse({ brandId: id, ask: "a", platforms: ["x"], ...v });
  assert.equal(r.success, false, JSON.stringify(v));
  return r.error!.issues[0]!.message;
};
assert.match(refused({ ask: "  " }), /Say what you want/);
assert.match(refused({ platforms: [] }), /at least one/);
assert.match(refused({ platforms: ["x", "x"] }), /once/);
assert.match(refused({ platforms: ["youtube"] }), /videos only/);
refused({ source: { kind: "trend" } });
refused({ org_id: id });
assert.equal(createAskSchema.safeParse({ brandId: id, platforms: ["x"], file: { path: "org/a/thing.jpg", name: "thing.jpg" } }).success, true, "a picture alone is enough");
assert.match(refused({ ask: "", file: { path: "org/a/look.jpg", name: "look.jpg", use: "look" } }), /Say what you want/);
assert.equal(createPickSchema.parse({ draftId: id, idea: 2 }).variantCount, 1);
assert.equal(createPickSchema.safeParse({ draftId: id, idea: 3 }).success, false);

// ---- slides fit the strictest platform ----
assert.equal(mostSlides(["instagram"]), 10);
assert.equal(mostSlides(["instagram", "x"]), 4);

// ---- who may make what ----
assert.deepEqual(createFormats(() => true), ["picture", "slides"]);
assert.deepEqual(createFormats((f) => f === "carousel_studio"), ["slides"]);
assert.deepEqual(createFormats(() => false), []);
// ---- the price: a picture changes nothing, a long PDF does ----
assert.equal(ideasCredits(), 1);
assert.equal(ideasCredits({ contentType: "image/jpeg", size: 9_000_000 }), 1);
assert.equal(ideasCredits({ contentType: "application/pdf", size: 1, pages: 6 }), 1);
assert.equal(ideasCredits({ contentType: "application/pdf", size: 1, pages: 20 }), 3);
// one of the two studios is enough to open the screen
assert.equal(canOpenScreen("create", "editor", [{ feature: "studio", level: "none" }, { feature: "carousel_studio", level: "view" }]), true);
assert.equal(canOpenScreen("create", "editor", [{ feature: "studio", level: "none" }, { feature: "carousel_studio", level: "none" }]), false);

// ---- whose numbers they are ----
assert.equal(answerNote({ text: "Which day?", answers: [] }, " Sunday "), "Which day? Sunday");
const d = { ask: "Bread sales up 300% this year. We give 20% off", notes: ["Free for the first 50"], material: "Price: 120 rupees" };
assert.match(ownWords(d, null), /300%[\s\S]*20% off[\s\S]*50[\s\S]*120/);
assert.doesNotMatch(ownWords(d, "Bread sales up 300% this year"), /300%/);
assert.match(ownWords(d, "Bread sales up 300% this year"), /20% off/);

console.log("create: ok");
