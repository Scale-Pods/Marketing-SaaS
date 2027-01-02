import assert from "node:assert/strict";
import { buildBrandContext, type CarouselOutline } from "@growth-os/shared";
import type { GatewayDeps, TextRequest } from "@growth-os/ai";
import type { CarouselJob, StudioJob } from "@growth-os/db";
import { carouselReviseHandler, studioReviseHandler, type ChangeStore } from "../src/studio/change";
import type { HandlerContext } from "../src/runner";

const log = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";

const post = (over: Partial<StudioJob> = {}): StudioJob =>
  ({
    id: "s1", org_id: ORG, brand_id: BRAND, job_id: "job-1", status: "drafting", post_type: "single", platform: "instagram", cost_credits: 13,
    copy: { hook: "Sunday bread", body: "We open on Sundays, 20% off.", hashtags: ["#bread"], cta: "Come by" },
    versions: [{ platform: "x", aspect_ratio: "1:1", body: "Open Sundays.", hashtags: [], content_item_id: "saved-x" }],
    history: [], ...over,
  }) as unknown as StudioJob;

const slides: CarouselOutline = [
  { type: "cover", eyebrow: "", headline: "Sunday bread", subhead: "Fresh" },
  { type: "step", label: "STEP 1", heading: "Come early", items: [{ heading: "Doors", body: "Open at 8" }] },
  { type: "cta", eyebrow: "", headline: "See you", action: "Come by" },
];
const carousel = (over: Partial<CarouselJob> = {}): CarouselJob =>
  ({ id: "c1", org_id: ORG, brand_id: BRAND, job_id: "job-1", status: "drafting", platform: "linkedin", cost_credits: 1, copy: { body: "Swipe" }, versions: [], outline: slides, history: [], exports: ["png"], ...over }) as unknown as CarouselJob;

const answer = { language: "English", hook: "Sunday bread", body: "Open Sundays, 20% off. Loved by 90% of people.", hashtags: ["#bread"], cta: "Come by", versions: { x: { hook: "", body: "Sundays: 20% off.", hashtags: [], cta: "" } } };

function setup(rows: { studio?: StudioJob; carousel?: CarouselJob }, reply: unknown = answer, draw?: () => Promise<void>) {
  const saves: { table: string; jobId: string; patch: Record<string, unknown> }[] = [];
  const learnt: string[] = [];
  const kept: [string, string, string][] = [];
  let drawn = 0;
  const store: ChangeStore = {
    studio: async (id, org) => (rows.studio?.id === id && rows.studio.org_id === org ? rows.studio : null),
    carousel: async (id, org) => (rows.carousel?.id === id && rows.carousel.org_id === org ? rows.carousel : null),
    loadBrandContext: async () => buildBrandContext({ brand: { id: BRAND, org_id: ORG, name: "Nina Bakery", status: "active", created_at: "", updated_at: "" }, profile: { only_cite_approved_facts: true } as never }),
    request: async () => ({ text: "They asked for: Sundays", given: "We open on Sundays, 20% off" }),
    save: async (table, _i, _o, jobId, patch) => void saves.push({ table, jobId, patch }),
    keepAsItWas: async (table, _i, _o, _j, status, message) => void kept.push([table, status, message]),
    remember: async (l) => void learnt.push(`${l.source}:${l.lesson}`),
    drawSlides: async () => {
      drawn++;
      await draw?.();
    },
  };
  const sent: TextRequest[] = [];
  const bill: string[] = [];
  const gateway: GatewayDeps = {
    ledger: { reserve: async () => void bill.push("reserve"), settle: async () => void bill.push("settle"), release: async () => void bill.push("release") },
    usage: { record: async () => {} },
    costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0001 }) },
    providerFor: () => ({ generate: async (r) => { sent.push(r); return { text: JSON.stringify(reply), inputTokens: 100, outputTokens: 100 }; } }),
    sleep: async () => {},
  };
  const run = (kind: "studio.revise" | "carousel.revise", input: unknown) => {
    const ctx: HandlerContext = { job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind, status: "running", input_ref: input, created_by: "u" }, heartbeat: async () => {} };
    const handler = kind === "studio.revise" ? studioReviseHandler : carouselReviseHandler;
    return handler({ store, gateway, model: "m", log, now: () => new Date("2027-01-02T00:00:00Z") })(ctx);
  };
  return { run, saves, kept, sent, bill, learnt, drawn: () => drawn };
}

const studioInput = { studio_job_id: "s1", change: { note: "Shorter", was: "done" } };
const carouselInput = { carousel_job_id: "c1", change: { note: "Warmer", was: "done" } };

void (async () => {
  // ---- new words, one credit, the old ones kept ----
  let t = setup({ studio: post() });
  const r = await t.run("studio.revise", studioInput);
  assert.equal(r.costCredits, 1);
  assert.deepEqual(t.bill, ["reserve", "settle"]);
  const p = t.saves[0]!.patch as { status: string; copy: { body: string }; versions: { body: string; content_item_id: string; aspect_ratio: string }[]; history: { note: string; copy: { body: string } }[]; cost_credits: number };
  assert.equal(p.status, "done");
  assert.equal(p.copy.body, "Open Sundays, 20% off.", "their own number stays, an invented one goes with its sentence");
  assert.deepEqual([p.versions[0]!.body, p.versions[0]!.content_item_id, p.versions[0]!.aspect_ratio], ["Sundays: 20% off.", "saved-x", "1:1"]);
  assert.equal(p.history[0]!.note, "Shorter");
  assert.equal(p.history[0]!.copy.body, "We open on Sundays, 20% off.");
  assert.equal(p.cost_credits, 14);
  assert.equal((p as { unsaved?: boolean }).unsaved, true, "a saved post is now out of date");
  assert.equal(t.sent.length, 1);

  assert.deepEqual(t.learnt, [], "nothing lasting was said");
  t = setup({ studio: post() }, { ...answer, lesson: "Keep it short" });
  await t.run("studio.revise", studioInput);
  assert.deepEqual(t.learnt, ["change:Keep it short"]);

  // ---- a job that no longer owns the row does nothing and costs nothing ----
  for (const row of [post({ job_id: "job-2" }), post({ status: "done" })]) {
    t = setup({ studio: row });
    await t.run("studio.revise", studioInput);
    assert.deepEqual([t.bill, t.saves, t.sent.length], [[], [], 0]);
  }
  t = setup({ studio: post({ brand_id: "other" }) });
  await assert.rejects(t.run("studio.revise", studioInput), /could not be found/);
  assert.deepEqual(t.bill, []);

  // ---- an answer that cannot be used: the post stays as it was, and nothing is charged ----
  t = setup({ studio: post() }, { nothing: true });
  await assert.rejects(t.run("studio.revise", studioInput));
  assert.deepEqual(t.bill, ["reserve", "release"]);
  assert.equal(t.saves.length, 0);
  assert.equal(t.kept[0]![1], "done");
  assert.match(t.kept[0]![2], /Nothing was charged/);

  // ---- an answer that changes nothing is free, and says why ----
  const asItWas = post();
  t = setup({ studio: asItWas }, { language: "English", ...asItWas.copy, versions: { x: { hook: "", body: "Open Sundays.", hashtags: [], cta: "" } } });
  await assert.rejects(t.run("studio.revise", studioInput));
  assert.deepEqual(t.bill, ["reserve", "release"]);
  assert.equal(t.saves.length, 0);
  assert.match(t.kept[0]![2], /as it was, so nothing was charged/);

  // ---- slides: new words, then drawn again without another charge ----
  const slideAnswer = { caption: "Swipe for Sunday", hashtags: ["#bread"], slides };
  t = setup({ carousel: carousel() }, slideAnswer);
  assert.equal((await t.run("carousel.revise", carouselInput)).costCredits, 1);
  const c = t.saves[0]!.patch as { status: string; outline: unknown[]; history: { outline: unknown[] }[]; copy: { body: string } };
  assert.deepEqual([c.status, c.copy.body, c.outline.length, c.history[0]!.outline.length], ["done", "Swipe for Sunday", 3, 3]);
  assert.equal(t.drawn(), 1);

  // drawing that cannot start is said, and the paid words stay
  t = setup({ carousel: carousel() }, slideAnswer, async () => {
    throw new Error("Two carousels are already rendering.");
  });
  await t.run("carousel.revise", carouselInput);
  assert.match(t.saves[1]!.patch.error_message as string, /Render again/);
  assert.equal(t.kept.length, 0);
  assert.deepEqual(t.bill, ["reserve", "settle"]);

  console.log("worker change: all tests passed");
})();
