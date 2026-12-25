import assert from "node:assert/strict";
import { AppError, buildBrandContext, type BlogBrief } from "@growth-os/shared";
import type { BlogDraft, CreditLedger, GatewayDeps } from "@growth-os/ai";
import { blogDraftHandler, type BlogStore } from "../src/blog/handlers";
import type { HandlerContext, JobRow } from "../src/runner";

const quietLog = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";
const SIGNAL = "33333333-3333-4333-8333-333333333333";

const brief: BlogBrief = {
  source: { kind: "topic" }, topic: "How to plan a launch week", goal: "teach", reader: "", length: "short", tone: "brand",
  points: "", keywords: [], link: "", questions: false, closing: false,
};
const words = "This sentence has exactly ten useful words in it today. ".repeat(25).trim();
const article = { title: "Launch week", summary: "A plan.", sections: [{ heading: "", parts: [{ type: "text", text: `${words} Sales rose 300% at once.` }] }] };

class MemStore implements BlogStore {
  saved: { orgId: string; brandId: string; writer: string | null; draft: BlogDraft }[] = [];
  existing: string | null = null;
  source: string | null = null;
  asked: unknown[] = [];
  async loadBrandContext() {
    return buildBrandContext({ brand: { id: BRAND, org_id: ORG, name: "Acme", status: "active", created_at: "", updated_at: "" } });
  }
  async postOfJob() {
    return this.existing;
  }
  async sourceText(orgId: string, brandId: string, source: BlogBrief["source"]) {
    this.asked.push([orgId, brandId, source.kind]);
    return this.source;
  }
  async create(job: JobRow & { brand_id: string }, draft: BlogDraft) {
    this.saved.push({ orgId: job.org_id, brandId: job.brand_id, writer: job.created_by, draft });
    return "post-1";
  }
}

function gateway(replies: unknown[]) {
  const log: string[] = [];
  const prompts: string[] = [];
  const ledger: CreditLedger = {
    async reserve({ credits }) { log.push(`reserve:${credits}`); },
    async settle({ actualCredits }) { log.push(`settle:${actualCredits}`); },
    async release() { log.push("release"); },
  };
  const d: GatewayDeps = {
    ledger,
    usage: { record: async () => {} },
    costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0005 }) },
    providerFor: () => ({
      generate: async (r) => {
        prompts.push(r.user);
        return { text: JSON.stringify(replies.length > 1 ? replies.shift() : replies[0]), inputTokens: 1500, outputTokens: 1500 };
      },
    }),
    sleep: async () => {},
  };
  return { d, log, prompts };
}

const ctxFor = (input: unknown, over: Partial<JobRow> = {}): HandlerContext => ({
  job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind: "blog.draft", status: "running", input_ref: input, created_by: "user-1", ...over },
  heartbeat: async () => {},
});
const run = (store: MemStore, g: ReturnType<typeof gateway>, input: unknown, over?: Partial<JobRow>) =>
  blogDraftHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor(input, over));

async function main() {
  // a draft is written once, for the job's own workspace, in the name of the person who asked, and metered
  {
    const store = new MemStore();
    const g = gateway([article]);
    const r = await run(store, g, brief);
    assert.deepEqual(r, { output: { blogPostId: "post-1" }, costCredits: 1 });
    assert.equal(store.saved.length, 1);
    assert.deepEqual([store.saved[0]!.orgId, store.saved[0]!.brandId, store.saved[0]!.writer], [ORG, BRAND, "user-1"]);
    assert.ok(!JSON.stringify(store.saved[0]!.draft.body).includes("300%"), "an invented statistic is cut");
    assert.deepEqual(g.log, ["reserve:1", "settle:1"]);
  }
  // delivered twice: the first post is returned, and nothing is written or charged again
  {
    const store = new MemStore();
    store.existing = "post-0";
    const g = gateway([article]);
    assert.deepEqual(await run(store, g, brief), { output: { blogPostId: "post-0" } });
    assert.ok(store.saved.length === 0 && g.log.length === 0 && g.prompts.length === 0);
  }
  // form answers that make no sense, or no brand: refused before any credits are touched
  for (const [input, over] of [[{}, {}], [{ ...brief, link: "javascript:alert(1)" }, {}], [brief, { brand_id: null }]] as const) {
    const store = new MemStore();
    const g = gateway([article]);
    await assert.rejects(run(store, g, input, over), AppError);
    assert.ok(g.log.length === 0 && store.saved.length === 0);
  }
  // a trend is read again by its id inside the workspace; one that is gone stops the job without a charge
  {
    const store = new MemStore();
    const g = gateway([article]);
    const fromTrend = { ...brief, source: { kind: "trend", signalId: SIGNAL } };
    await assert.rejects(run(store, g, fromTrend), /no longer there/);
    assert.deepEqual(store.asked, [[ORG, BRAND, "trend"]]);
    assert.equal(g.log.length, 0);
    store.source = "Trend from Google: launches";
    await run(store, g, fromTrend);
    assert.ok(g.prompts[0]!.includes("Trend from Google: launches"));
  }
  // an unusable answer is asked for once more; two in a row give the credits back and leave no post
  {
    const store = new MemStore();
    const g = gateway([{ sections: [] }, article]);
    await run(store, g, brief);
    assert.equal(g.prompts.length, 2);
    assert.equal(store.saved.length, 1);
    const bad = gateway([{ sections: [] }]);
    const none = new MemStore();
    await assert.rejects(run(none, bad, brief), /could not use/);
    assert.ok(bad.log.includes("release") && !bad.log.some((l) => l.startsWith("settle")) && none.saved.length === 0);
  }
  process.stdout.write("✓ blog draft job tests PASSED\n");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
