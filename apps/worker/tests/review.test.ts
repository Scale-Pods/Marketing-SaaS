import assert from "node:assert/strict";
import { buildBrandContext, type BrandContext } from "@growth-os/shared";
import type { CreditLedger, GatewayDeps } from "@growth-os/ai";
import { contentReviseHandler, type ReviseItem, type ReviseStore } from "../src/review/handlers";
import type { HandlerContext, JobRow } from "../src/runner";

const quietLog = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER_ORG = "99999999-9999-9999-9999-999999999999";
const BRAND = "22222222-2222-2222-2222-222222222222";

function brandCtx(): BrandContext {
  return buildBrandContext({
    brand: { id: BRAND, org_id: ORG, name: "Acme Robotics", status: "active", created_at: "", updated_at: "" },
    profile: { only_cite_approved_facts: true } as never,
    kit: null as never,
    facts: [{ id: "f1", org_id: ORG, brand_id: BRAND, statement: "Cuts changeover time by 5 hours per week", source: null, approved: true, created_at: "", updated_at: "" }],
  });
}

function item(over: Partial<ReviseItem> = {}): ReviseItem {
  return { id: "item-1", org_id: ORG, brand_id: BRAND, status: "rejected", platform: "instagram", title: "Faster changeovers", body: "A long caption that runs on and on.", hashtags: ["#robots"], cta: "Book a demo", ...over };
}

class MemStore implements ReviseStore {
  learnt: string[] = [];
  remember = async (l: { source: string; lesson: string }) => {
    this.learnt.push(`${l.source}:${l.lesson}`);
  };
  applied: Array<{ id: string; actor: string | null; body: string; hashtags: string[]; note: string; title: string }> = [];
  constructor(private row: ReviseItem) {}
  async getItem(id: string, orgId: string) {
    return this.row.id === id && this.row.org_id === orgId ? structuredClone(this.row) : null;
  }
  async loadBrandContext() {
    return brandCtx();
  }
  async applyRevision(i: ReviseItem, actor: string | null, rev: { title: string; body: string; hashtags: string[] }, note: string) {
    this.applied.push({ id: i.id, actor, body: rev.body, hashtags: rev.hashtags, note, title: rev.title });
  }
}

const costs = { get: async (model: string) => ({ model, unit: "per_1k_tokens" as const, usdPerUnit: 0.0006 }) };

function gateway(reply: () => unknown) {
  const log: string[] = [];
  const ledger: CreditLedger = {
    async reserve({ credits }) {
      log.push(`reserve:${credits}`);
    },
    async settle({ actualCredits }) {
      log.push(`settle:${actualCredits}`);
    },
    async release() {
      log.push("release");
    },
  };
  const d: GatewayDeps = {
    ledger,
    usage: { record: async () => {} },
    costs,
    providerFor: () => ({ generate: async () => ({ text: JSON.stringify(reply()), inputTokens: 500, outputTokens: 300 }) }),
    sleep: async () => {},
  };
  return { d, log };
}

function ctxFor(input: unknown, over: Partial<JobRow> = {}): HandlerContext {
  return {
    job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind: "content.revise", status: "running", input_ref: input, created_by: "user-1", ...over },
    heartbeat: async () => {},
  };
}

async function main() {
  // ---- a sent-back post is rewritten; the revision is metered and an invented statistic is cut ------------
  {
    const store = new MemStore(item());
    const g = gateway(() => ({ title: "Changeovers, faster", body: "Shorter. Our robots cut changeover time by 5 hours per week. Now 300% faster.", hashtags: ["robots", "#factory"], cta: "Book a demo" }));
    const r = await contentReviseHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({ content_item_id: "item-1", note: "make it shorter" }));
    assert.equal(store.applied.length, 1, "the revision is applied once");
    assert.equal(store.applied[0]!.actor, "user-1");
    assert.equal(store.applied[0]!.note, "make it shorter");
    assert.ok(store.applied[0]!.body.includes("5 hours per week"), "an approved fact stays");
    assert.ok(!store.applied[0]!.body.includes("300%"), "an invented statistic is cut");
    assert.deepEqual(store.applied[0]!.hashtags, ["#robots", "#factory"], "hashtags are normalised");
    assert.ok((r.costCredits ?? 0) >= 1, "the revision is metered");
    assert.deepEqual(store.learnt, [], "no lasting taste in this answer");
    const taught = new MemStore(item());
    await contentReviseHandler({ store: taught, gateway: gateway(() => ({ body: "Short.", hashtags: [], lesson: "Keep it short" })).d, model: "gpt-6-luna", log: quietLog })(ctxFor({ content_item_id: "item-1", note: "shorter" }));
    assert.deepEqual(taught.learnt, ["review:Keep it short"]);
    assert.ok(g.log[0]!.startsWith("reserve:") && g.log.some((l) => l.startsWith("settle:")), "credits are reserved, then settled");
  }

  // ---- no note: refused before anything is charged ------------------------------------------------------
  {
    const store = new MemStore(item());
    const g = gateway(() => ({}));
    await assert.rejects(contentReviseHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({ content_item_id: "item-1", note: "   " })), /what should change/);
    assert.deepEqual(g.log, [], "no credits touched");
    assert.equal(store.applied.length, 0);
  }

  // ---- a post that is in review or approved is not rewritten behind the reviewer's back --------------------
  for (const status of ["in_review", "approved", "published"]) {
    const store = new MemStore(item({ status }));
    const g = gateway(() => ({}));
    await assert.rejects(contentReviseHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({ content_item_id: "item-1", note: "shorter" })), /in review or already approved/);
    assert.deepEqual(g.log, [], `no credits touched for ${status}`);
  }

  // ---- another workspace's post is not found ---------------------------------------------------------------
  {
    const store = new MemStore(item({ org_id: OTHER_ORG }));
    const g = gateway(() => ({}));
    await assert.rejects(contentReviseHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({ content_item_id: "item-1", note: "shorter" })), /not found/);
    assert.deepEqual(g.log, []);
  }

  // ---- an unusable answer fails the job, releases the credits and applies nothing -----------------------------
  {
    const store = new MemStore(item());
    const g = gateway(() => ({ title: "x", body: "", hashtags: [], cta: "" }));
    await assert.rejects(contentReviseHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({ content_item_id: "item-1", note: "shorter" })));
    assert.ok(g.log.includes("release"), "nothing charged for a failed revision");
    assert.equal(store.applied.length, 0);
  }

  // ---- a job without a post id is refused ----------------------------------------------------------------------
  {
    const store = new MemStore(item());
    const g = gateway(() => ({}));
    await assert.rejects(contentReviseHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({})), /no post to revise/);
  }

  console.log("review revision tests passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
