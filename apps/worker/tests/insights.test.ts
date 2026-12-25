import assert from "node:assert/strict";
import { AppError, buildBrandContext, type InsightsContent } from "@growth-os/shared";
import type { CreditLedger, GatewayDeps, InsightPost } from "@growth-os/ai";
import { analyticsInsightsHandler, type InsightsStore } from "../src/insights";
import type { HandlerContext } from "../src/runner";

const quietLog = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";
const reply = { summary: "Short questions work.", winning_hooks: ["Ask first"], scores: { hooks: 7, captions: 6, calls_to_action: 4, variety: 5 }, audience: [{ label: "Replies", text: "To questions." }] };

const posts = (n: number): InsightPost[] =>
  Array.from({ length: n }, (_, i) => ({ platform: "instagram", publishedAt: `2026-12-${String(i + 1).padStart(2, "0")}T10:00:00.000Z`, caption: `Post ${i}`, engagement: i, likes: i, comments: 0, shares: 0, saves: 0, views: 100 }));

class MemStore implements InsightsStore {
  saved: { orgId: string; brandId: string; jobId: string; analyzed: number; content: InsightsContent }[] = [];
  done = false;
  asked: unknown[] = [];
  constructor(private list: InsightPost[]) {}
  async loadBrandContext() {
    return buildBrandContext({ brand: { id: BRAND, org_id: ORG, name: "Acme", status: "active", created_at: "", updated_at: "" } });
  }
  async savedByJob() {
    return this.done;
  }
  async posts(orgId: string, brandId: string, since: string) {
    this.asked.push([orgId, brandId, since < new Date().toISOString()]);
    return this.list;
  }
  async save(row: { orgId: string; brandId: string; jobId: string; analyzed: number; content: InsightsContent }) {
    this.saved.push(row);
  }
}

function run(store: MemStore) {
  const log: string[] = [];
  const ledger: CreditLedger = {
    async reserve() { log.push("reserve"); },
    async settle() { log.push("settle"); },
    async release() { log.push("release"); },
  };
  const gateway: GatewayDeps = {
    ledger,
    usage: { record: async () => {} },
    costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0005 }) },
    providerFor: () => ({ generate: async () => ({ text: JSON.stringify(reply), inputTokens: 1000, outputTokens: 500 }) }),
    sleep: async () => {},
  };
  const job = { id: "99999999-9999-4999-8999-999999999999", org_id: ORG, brand_id: BRAND, created_by: null, input_ref: {} };
  const handler = analyticsInsightsHandler({ store, gateway, model: "fake", log: quietLog });
  return { log, result: handler({ job, heartbeat: async () => {} } as unknown as HandlerContext) };
}

async function main() {
  // too few posts: said so before any money is touched
  const few = new MemStore(posts(9));
  const a = run(few);
  await assert.rejects(a.result, (e: unknown) => e instanceof AppError && /at least 10/i.test(e.message));
  assert.deepEqual(a.log, []);
  assert.equal(few.saved.length, 0);

  const enough = new MemStore(posts(12));
  const b = run(enough);
  const out = await b.result;
  assert.deepEqual(b.log, ["reserve", "settle"]);
  assert.equal(enough.saved.length, 1);
  assert.equal(enough.saved[0]!.analyzed, 12);
  assert.equal(enough.saved[0]!.content.summary, "Short questions work.");
  assert.deepEqual(enough.asked, [[ORG, BRAND, true]]);
  assert.ok(typeof out?.costCredits === "number");

  // delivered twice: nothing is asked or charged again
  const again = new MemStore(posts(12));
  again.done = true;
  const c = run(again);
  await c.result;
  assert.deepEqual(c.log, []);
  assert.equal(again.saved.length, 0);
}

main().then(
  () => console.log("✓ insights tests passed"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
