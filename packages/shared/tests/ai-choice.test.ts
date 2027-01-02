import assert from "node:assert/strict";
import { AI_CHOICES, aiChoice, aiChoiceOf, aiModelName, aiOptions, aiPrice } from "../src/ai-choice";
import { creditsText } from "../src/money";
import { askModel, type AskRates } from "../src/ask-ai";
import { ESTIMATED_CREDITS } from "../src/queues";

const strong: AskRates = { input: 0.002, cached: 0.0001, write: 0.0025, output: 0.01 };
const rates = new Map(AI_CHOICES.flatMap((c) => (c.model ? [[c.model, strong] as const] : [])));
const everyone = ["anthropic", "openai", "google"];

// ---- every choice is a real model of the maker it names ----
for (const c of AI_CHOICES) if (c.model) assert.equal(askModel(c.model)?.provider, c.provider);
assert.equal(aiChoice("claude").label, "Claude");
for (const odd of [undefined, null, "", "gpt-9", {}]) assert.equal(aiChoice(odd).id, "fast", "anything unknown is the fast one");
assert.equal(aiChoiceOf("gpt-6.2-sol").id, "openai");
for (const old of [null, undefined, "gpt-6-luna"]) assert.equal(aiChoiceOf(old).id, "fast");
assert.equal(aiModelName("claude-sonnet-5-6"), "Claude Sonnet 5.6");
assert.equal(aiModelName(null), null);

// ---- prices ----
assert.deepEqual(aiPrice(aiChoice("fast"), "strategy", null), { about: ESTIMATED_CREDITS["strategy.generate"], most: ESTIMATED_CREDITS["strategy.generate"]! + 5 });
assert.deepEqual(aiPrice(aiChoice("fast"), "report", null, { parts: 2, credits: 3 }), { about: 6, most: 11 });
const s = aiPrice(aiChoice("claude"), "strategy", strong);
assert.deepEqual(aiPrice(aiChoice("openai"), "strategy", strong), { about: 7, most: 18 });
assert.ok(["claude", "gemini", "openai"].every((id) => aiPrice(aiChoice(id), "strategy", strong, { scope: "month" }).about > aiPrice(aiChoice(id), "strategy", strong, { scope: "week" }).about), "a month has more posts to write than a week");
assert.deepEqual(aiPrice(aiChoice("openai"), "strategy", strong, { scope: "week" }), aiPrice(aiChoice("openai"), "strategy", strong));
for (const j of ["report", "strategy"] as const) assert.ok(["claude", "gemini", "openai"].every((id) => aiPrice(aiChoice(id), j, id === "gemini" ? { ...strong, input: 0.0015, output: 0.0075 } : strong).about > aiPrice(aiChoice("fast"), j, null).about), "Fast is the cheapest");
assert.deepEqual([creditsText(1), creditsText(6)], ["1 credit ($0.01 · ₹0.95)", "6 credits ($0.06 · ₹5.68)"]);
// What the same report cost on 31 Dec 2026, and a week's strategy with its goal and stages: the price shown is within a credit of it.
const gemini: AskRates = { input: 0.0015, cached: 0.00015, write: 0.0015, output: 0.0075 };
for (const [id, job, rate, charged] of [["openai", "report", strong, 6], ["openai", "strategy", strong, 6], ["openai", "section", strong, 1], ["openai", "calendar", strong, 2], ["gemini", "report", gemini, 6], ["claude", "report", strong, 15]] as const) {
  const p = aiPrice(aiChoice(id), job, rate);
  assert.ok(Math.abs(p.about - charged) <= 1, `${id} ${job}: ${p.about} for ${charged}`);
}
// The longest website text there can be (50,000 characters, read by four parts) still fits in what is held.
for (const [id, more, long] of [["openai", 1, 1], ["claude", 1.6, 2.9]] as const) assert.ok(aiPrice(aiChoice(id), "report", strong).most > (4 * 13.5 * more * strong.input + 3.3 * long * strong.output) * 100, id);
assert.ok(aiPrice(aiChoice("claude"), "report", strong).about > s.about);
assert.deepEqual(aiPrice(aiChoice("claude"), "report", strong, { credits: 4 }).about, aiPrice(aiChoice("claude"), "report", strong).about + 4, "reading pages costs the same whoever writes");
assert.ok(aiPrice(aiChoice("claude"), "report", strong, { parts: 2 }).about > aiPrice(aiChoice("claude"), "report", strong).about);
for (const c of AI_CHOICES) for (const j of ["report", "strategy", "section", "calendar"] as const) {
  const p = aiPrice(c, j, c.model ? strong : null);
  assert.ok(Number.isInteger(p.about) && p.about > 0 && p.most >= p.about, `${c.id} ${j}`);
}

// A month's calendar has room for its 30 posts in what is held, even with the AI that writes most.
assert.ok(aiPrice(aiChoice("claude"), "calendar", strong, { scope: "month" }).most >= 12);
assert.equal(aiPrice(aiChoice("openai"), "calendar", strong).about, 2);

// ---- only what is switched on is offered ----
assert.deepEqual(aiOptions("strategy", everyone, rates).map((o) => o.id), ["fast", "claude", "gemini", "openai"]);
assert.deepEqual(aiOptions("strategy", ["openai", "google"], rates).map((o) => o.id), ["fast", "gemini", "openai"]);
assert.deepEqual(aiOptions("strategy", [], rates).map((o) => o.id), ["fast"], "with no word from the worker, only what has always worked");
assert.deepEqual(aiOptions("strategy", everyone, new Map()).map((o) => o.id), ["fast"], "a model without a price is not given away");
assert.equal(aiOptions("report", everyone, rates).find((o) => o.id === "claude")?.name, "Claude Sonnet 5.6");

console.log("AI choice rules OK");
