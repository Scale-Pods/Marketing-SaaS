import assert from "node:assert/strict";
import {
  ASK_LIMITS, ASK_MODELS, ASK_TOP_PLANS, askCostUsd, askModel, askModelsFor, askSendSchema, buildObjectKey, canAsk, creditsLabel,
  defaultAskModel, holdCredits, levelFor, parseObjectKey, pdfPages, todayIn, typicalCredits, validateUploadRequest, type AskRates,
} from "../src";

const everyone = ["anthropic", "openai", "google"] as const;

// ---- who and what ----
assert.equal(canAsk("viewer"), false, "viewers do not spend credits");
for (const role of ["owner", "admin", "editor", "reviewer"]) assert.equal(canAsk(role), true, role);

// ---- only models with a key, in the plan and allowed ----
const openaiOnly = askModelsFor({ providers: ["openai"], planId: "starter", allowed: null });
assert.deepEqual(openaiOnly.map((m) => m.id), ["gpt-6-luna", "gpt-6.2-sol"], "no top model on a small plan");
assert.equal(defaultAskModel(openaiOnly)?.id, "gpt-6.2-sol");
assert.equal(defaultAskModel(askModelsFor({ providers: everyone, planId: "pro", allowed: null }))?.id, "claude-sonnet-5-6");
for (const plan of ASK_TOP_PLANS) assert.ok(askModelsFor({ providers: everyone, planId: plan, allowed: null }).some((m) => m.tier === "top"), plan);
assert.ok(!askModelsFor({ providers: everyone, planId: "pro", allowed: null }).some((m) => m.tier === "top"));
assert.deepEqual(askModelsFor({ providers: everyone, planId: "pro", allowed: ["gpt-6-luna", "gpt-6.3-astra"] }).map((m) => m.id), ["gpt-6-luna"], "allowing a model does not add it to the plan");
assert.deepEqual(askModelsFor({ providers: everyone, planId: "agency", allowed: [] }), [], "an empty list switches chat off");
assert.equal(new Set(ASK_MODELS.map((m) => m.id)).size, ASK_MODELS.length);

// ---- levels a model does not have ----
assert.equal(levelFor(askModel("gemini-3.8-flash")!, "xhigh"), "high");
assert.equal(levelFor(askModel("claude-sonnet-5-6")!, "xhigh"), "xhigh");

// ---- money ----
const sonnet: AskRates = { input: 0.002, cached: 0.0001, write: 0.0025, output: 0.01 };
assert.equal(askCostUsd(sonnet, { input: 20_000, cached: 0, write: 0, output: 1_000 }), 0.05);
assert.ok(typicalCredits(sonnet, "medium", 0) > 1 && typicalCredits(sonnet, "medium", 0) < 10);
assert.ok(typicalCredits(sonnet, "high", 40_000) > typicalCredits(sonnet, "medium", 0));
assert.equal(creditsLabel(0.3), "under 1 credit ($0.01 · ₹0.95)");
assert.equal(creditsLabel(5.2), "about 5 credits ($0.05 · ₹4.73)");
const hold = holdCredits(sonnet, "medium", 0);
assert.ok(hold > typicalCredits(sonnet, "medium", 0), "the hold covers more than a typical question");
assert.equal(holdCredits({ input: 0.0001, cached: 0, write: 0.000125, output: 0.0005 }, "low", 0), 1, "never less than one");
assert.equal(holdCredits({ input: 1, cached: 1, write: 1, output: 1 }, "xhigh", 100_000), ASK_LIMITS.maxHoldUsd * 100, "capped");

// ---- what a question may be ----
assert.ok(askSendSchema.safeParse({ model: "m", level: "low", message: "hi" }).success);
assert.ok(!askSendSchema.safeParse({ model: "m", level: "low", message: "   " }).success, "empty");
assert.ok(askSendSchema.safeParse({ model: "m", level: "low", message: "", files: [{ key: "k".repeat(20), name: "a.png" }] }).success);
assert.ok(!askSendSchema.safeParse({ model: "m", level: "max", message: "hi" }).success);
assert.ok(!askSendSchema.safeParse({ model: "m", level: "low", message: "hi", orgId: "x" }).success, "no extra fields");
assert.ok(!askSendSchema.safeParse({ model: "m", level: "low", message: "x".repeat(ASK_LIMITS.maxQuestionChars + 1) }).success);

// ---- today where the person is ----
const late = new Date("2026-12-27T20:00:00Z");
assert.equal(todayIn("Asia/Kolkata", late).date, "2026-12-28");
assert.equal(todayIn("America/New_York", late).date, "2026-12-27");
assert.equal(todayIn("Not/AZone", late).timeZone, "Asia/Kolkata");

// ---- attachments ----
validateUploadRequest({ kind: "chat-file", contentType: "application/pdf", size: 1000 });
assert.throws(() => validateUploadRequest({ kind: "chat-file", contentType: "video/mp4", size: 1000 }));
assert.equal(parseObjectKey(buildObjectKey({ orgId: "11111111-1111-4111-8111-111111111111", brandId: null, kind: "chat-file", contentType: "image/png" }))?.kind, "chat-file");
const bytes = (s: string) => new TextEncoder().encode(s);
assert.equal(pdfPages(bytes("1 0 obj << /Type /Pages /Count 2 >> 2 0 obj << /Type /Page >> 3 0 obj <</Type/Page>>")), 2);
assert.equal(pdfPages(bytes("%PDF-1.7 compressed")), null);

console.log("ask-ai: all checks passed");
