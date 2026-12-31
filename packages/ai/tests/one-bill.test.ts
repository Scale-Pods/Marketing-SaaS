import assert from "node:assert/strict";
import { AppError } from "@growth-os/shared";
import { ProviderFailure, chatTextProvider, generateJson, generateText, oneBill, runMetered, textPrice, type ChatEngine, type ChatTurnResult, type CostSource, type CreditLedger, type GatewayDeps, type TextProvider, type TextResponse, type UsageRecord } from "../src";

const PRICE: Record<string, number> = { "claude-sonnet-5-6@in": 0.002, "claude-sonnet-5-6@cached": 0.0001, "claude-sonnet-5-6@write": 0.0025, "claude-sonnet-5-6@out": 0.01, "gpt-6-luna": 0.0005, "a page": 0.02 };
const costs: CostSource = {
  async get(model) {
    if (PRICE[model] === undefined) throw new Error(`no price for ${model}`);
    return { model, unit: "per_1k_tokens", usdPerUnit: PRICE[model] };
  },
};

function setup(balance: number, answers: (TextResponse | Error)[]) {
  const log: string[] = [];
  const usage: UsageRecord[] = [];
  let held = 0;
  let left = balance;
  const ledger: CreditLedger = {
    async reserve({ jobId, credits }) {
      if (left < credits) throw new Error("INSUFFICIENT_CREDITS");
      left -= held = credits;
      log.push(`hold ${credits} for ${jobId}`);
    },
    async settle({ actualCredits }) {
      left += held - actualCredits;
      log.push(`charge ${actualCredits}`);
    },
    async release() {
      left += held;
      log.push("return");
    },
  };
  const provider: TextProvider = {
    async generate() {
      const next = answers.shift();
      if (!next) throw new Error("no more answers");
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const d: GatewayDeps = { ledger, usage: { record: async (u) => void usage.push(u) }, costs, providerFor: () => provider, sleep: async () => {} };
  return { d, log, usage, balance: () => left };
}
const says = (input: number, output: number): TextResponse => ({ text: "Fine.", inputTokens: input, outputTokens: output });
const ask = (model: string, n: number) => ({ orgId: "o", userId: "u", jobId: `child-${n}`, model, system: "s", user: "u", maxOutputTokens: 1000 });
const bill = { orgId: "o", userId: "u", jobId: "job", holdCredits: 30 };
const CLAUDE = "claude-sonnet-5-6";

async function main() {
  // ---- reading and writing have their own prices ----
  {
    const claude = await textPrice(costs, CLAUDE);
    assert.equal(claude({ input: 1000, cached: 0, write: 0, output: 1000 }), 0.012);
    assert.equal(claude({ input: 0, cached: 1000, write: 1000, output: 0 }), 0.0026);
    assert.equal((await textPrice(costs, "gpt-6-luna"))({ input: 1000, cached: 0, write: 0, output: 1000 }), 0.001, "the quick model keeps its one price");
    await assert.rejects(textPrice(costs, "gpt-6.2-sol"), /no price/, "a model without all its prices is refused, not given away");
  }
  // ---- the whole job is one charge at the exact cost, rounded up once ----
  {
    const s = setup(100, [says(1000, 200), says(1000, 200), says(1000, 200)]);
    const r = await oneBill(s.d, bill, async (g) => {
      for (const n of [1, 2, 3]) await generateText(g, ask(CLAUDE, n));
      return "report";
    });
    assert.equal(r.value, "report");
    assert.equal(r.costUsd.toFixed(3), "0.012");
    assert.equal(r.credits, 2, "0.4 + 0.4 + 0.4 of a credit is 2, not 3");
    assert.deepEqual(s.log, ["hold 30 for job", "charge 2"], "held and charged once, under the job's own id");
    assert.equal(s.balance(), 98);
    assert.equal(s.usage.length, 3, "each call is still recorded");
    assert.equal(s.usage.reduce((sum, u) => sum + u.credits, 0), 2, "and the parts add up to the charge");
  }
  // ---- the quick model too: eight small steps are one credit, not eight ----
  {
    const s = setup(100, Array.from({ length: 8 }, () => says(1500, 500)));
    const r = await oneBill(s.d, bill, async (g) => {
      for (let n = 0; n < 8; n++) await generateText(g, ask("gpt-6-luna", n));
    });
    assert.equal(r.costUsd.toFixed(3), "0.008");
    assert.equal(r.credits, 1);
    assert.equal(s.usage.reduce((sum, u) => sum + u.credits, 0), 1);
  }
  // ---- answers that cannot be used are free for the customer, and what they cost us is on record ----
  {
    const s = setup(100, [says(1000, 1000), says(1000, 1000)]);
    await assert.rejects(oneBill(s.d, bill, async (g) => generateJson(g, { ...ask(CLAUDE, 1), validate: (v) => v })), /could not use/);
    assert.equal(s.balance(), 100);
    assert.deepEqual(s.usage.map((u) => [u.credits, u.costUsd]), [[0, 0.024]]);
  }
  // ---- a job that fails costs nothing, however far it got ----
  {
    const s = setup(100, [says(9000, 3000), new ProviderFailure("down", 400, false)]);
    await assert.rejects(oneBill(s.d, bill, async (g) => void (await generateText(g, ask(CLAUDE, 1)), await generateText(g, ask(CLAUDE, 2)))), /did not respond/);
    assert.deepEqual(s.log, ["hold 30 for job", "return"]);
    assert.equal(s.balance(), 100);
    assert.deepEqual(s.usage.map((u) => [u.credits, u.costUsd > 0]), [[0, true]], "what it cost us is still on record");
  }
  // ---- never more than was held, and a job that runs away is stopped ----
  {
    const s = setup(100, [says(0, 40_000)]);
    assert.equal((await oneBill(s.d, bill, (g) => generateText(g, ask(CLAUDE, 1)))).credits, 30);
    const run = setup(100, [says(0, 40_000), says(0, 1)]);
    await assert.rejects(oneBill(run.d, bill, async (g) => void (await generateText(g, ask(CLAUDE, 1)), await generateText(g, ask(CLAUDE, 2)))), /more than the most it may cost/);
    assert.equal(run.balance(), 100);
  }
  // ---- too few credits: refused before anything is asked ----
  {
    const s = setup(10, []);
    await assert.rejects(oneBill(s.d, bill, async () => assert.fail("must not run")), (e: unknown) => e instanceof AppError && e.code === "INSUFFICIENT_CREDITS");
    assert.deepEqual(s.log, []);
  }
  // ---- pages read for a report are part of the same charge ----
  {
    const s = setup(100, [says(1000, 200)]);
    const r = await oneBill(s.d, bill, (g) =>
      runMetered(g, { orgId: "o", userId: "u", jobId: "child-s", estimateUsd: 0.02, uses: {} }, async (m) => {
        await m.external("a page", 1);
        await generateText(g, ask(CLAUDE, 1));
      }),
    );
    assert.equal(r.credits, 3, "2 for the page and 0.4 for the writing");
    assert.deepEqual(s.log, ["hold 30 for job", "charge 3"]);
  }
  // ---- the chat connections as a text provider ----
  {
    const turn = (over: Partial<ChatTurnResult>, text = "Hello"): { engine: ChatEngine; asked: { max?: number; level?: string; tools?: number; once?: boolean } } => {
      const asked: { max?: number; level?: string; tools?: number; once?: boolean } = {};
      return {
        asked,
        engine: (start) => {
          asked.level = start.level;
          asked.once = start.once;
          asked.tools = start.tools.length;
          return {
            async turn(o) {
              asked.max = o.maxOutputTokens;
              for (const piece of text ? [text.slice(0, 2), text.slice(2)] : []) o.onText(piece);
              return { stop: "done", calls: [], usage: { input: 10, cached: 20, write: 30, output: 40 }, ...over };
            },
            results() {},
          };
        },
      };
    };
    const req = { model: CLAUDE, system: "s", user: "u", maxOutputTokens: 1200 };
    const good = turn({});
    assert.deepEqual(await chatTextProvider(good.engine, "low").generate(req), { text: "Hello", inputTokens: 10, cachedTokens: 20, writeTokens: 30, outputTokens: 40 });
    assert.equal(good.asked.once, true);
    assert.ok(good.asked.max! > 1200 && good.asked.level === "low" && good.asked.tools === 0, "thinking has room of its own");
    for (const stop of ["refused", "length"] as const) await assert.rejects(chatTextProvider(turn({ stop }).engine, "low").generate(req), (e: unknown) => e instanceof ProviderFailure && !e.retryable, `${stop} is not an answer`);
    await assert.rejects(chatTextProvider(turn({}, "").engine, "low").generate(req), ProviderFailure);
  }
  console.log("one bill OK");
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
