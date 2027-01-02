import assert from "node:assert/strict";
import sharp from "sharp";
import { AppError, buildBrandContext } from "@growth-os/shared";
import type { GatewayDeps, TextRequest } from "@growth-os/ai";
import type { CreateDraft } from "@growth-os/db";
import { createIdeasHandler } from "../src/create/handler";
import type { CreateStore } from "../src/create/store";
import type { ObjectStore } from "../src/r2";
import type { HandlerContext } from "../src/runner";

const log = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";
const draft = (over: Partial<CreateDraft> = {}): CreateDraft => ({
  id: "d1", org_id: ORG, brand_id: BRAND, status: "thinking", ask: "We open on Sundays, 20% off", notes: [], source_kind: "topic", signal_id: null, plan_post_id: null, source_post_id: null,
  platforms: ["instagram", "x"], formats: ["picture", "slides"], style_id: "brand", look_text: null, file_path: null, file_name: null, file_kind: null, file_use: "show", ideas: [], question: null, material: null,
  picked: null, settings: {}, studio_job_id: null, carousel_job_id: null, job_id: "job-1", sent_at: null, tries: 0, error_message: null, created_by: "u", created_at: "", updated_at: "", ...over,
});
const idea = { format: "picture", title: "20% off on Sunday", what: "A loaf on a table. Loved by 90% of people. Warm and simple.", opening: "Sunday bread, 20% off, 5x fresher", look: "Warm film photo with soft morning light.", slides: null };
const answer = { ideas: [idea, { ...idea, format: "slides", slides: 9 }, idea], question: { text: "From what time?", answers: ["8 am", "10 am"] }, material: "" };

function setup(d: CreateDraft, reply: unknown = answer) {
  const saved: Parameters<CreateStore["save"]>[2][] = [];
  const learnt: string[] = [];
  const failed: string[] = [];
  const store: CreateStore = {
    getByJob: async (jobId, orgId) => (d.job_id === jobId && d.org_id === orgId ? d : null),
    loadBrandContext: async () => buildBrandContext({ brand: { id: BRAND, org_id: ORG, name: "Nina Bakery", status: "active", created_at: "", updated_at: "" }, profile: { only_cite_approved_facts: true } as never }),
    sourceText: async () => "Where it came from",
    trendTopic: async () => (d.signal_id ? "Bread up 300%" : null),
    recent: async () => ["An older post"],
    pastLooks: async () => ["A look they liked"],
    memory: async () => ({ approved: ["An approved opening"], sentBack: [], best: [], pictureAsks: [] }),
    remember: async (l) => void learnt.push(`${l.source}:${l.lesson}`),
    save: async (_i, _o, r) => void saved.push(r),
    fail: async (_d, m) => void failed.push(m),
  };
  const files = new Map<string, Buffer>();
  const objects: ObjectStore = { get: async (k) => files.get(k) ?? Promise.reject(new Error("NoSuchKey")), put: async () => {}, signedGet: async () => "" };
  const sent: TextRequest[] = [];
  const bill: string[] = [];
  const gateway: GatewayDeps = {
    ledger: { reserve: async () => void bill.push("reserve"), settle: async () => void bill.push("settle"), release: async () => void bill.push("release") },
    usage: { record: async () => {} },
    costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0001 }) },
    providerFor: () => ({ generate: async (r) => { sent.push(r); return { text: JSON.stringify(reply), inputTokens: 100, outputTokens: 100 }; } }),
    sleep: async () => {},
  };
  const ctx: HandlerContext = { job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind: "create.ideas", status: "running", input_ref: {}, created_by: "u" }, heartbeat: async () => {} };
  return { run: (over: Partial<HandlerContext["job"]> = {}) => createIdeasHandler({ store, objects, gateway, model: "m", log })({ ...ctx, job: { ...ctx.job, ...over } }), saved, failed, files, sent, bill, learnt };
}

void (async () => {
  // ---- three ideas, one credit, invented figures out and the person's own in ----
  let t = setup(draft());
  const r = await t.run();
  assert.equal(r.costCredits, 1);
  assert.deepEqual(t.bill, ["reserve", "settle"]);
  const s = t.saved[0]!;
  assert.equal(s.ideas[0]!.title, "20% off on Sunday", "their own number stays");
  assert.equal(s.ideas[0]!.what, "A loaf on a table. Warm and simple.", "an invented figure goes with its sentence");
  assert.equal(s.ideas[0]!.opening, "Sunday bread, 20% off, fresher");
  assert.equal(s.ideas[1]!.slides, 4, "X takes four pictures at most");
  assert.match(t.sent[0]!.user, /An approved opening/, "their own history shows their taste");
  assert.deepEqual(t.learnt, [], "nothing was said about ideas");
  const again = setup(draft({ notes: ["Funnier"] }), { ...answer, lesson: "Be playful" });
  await again.run();
  assert.deepEqual(again.learnt, ["idea:Be playful"]);
  assert.equal(s.question?.text, "From what time?");
  assert.match(t.sent[0]!.user, /Where it came from[\s\S]*A look they liked[\s\S]*An older post/);
  assert.equal(t.sent[0]!.files, undefined);

  // a trend's number is not theirs, even when it was put in the box for them
  t = setup(draft({ ask: "Bread up 300%", signal_id: "s1" }), { ...answer, ideas: [{ ...idea, title: "Bread up 300% now" }, idea, idea] });
  await t.run();
  assert.equal(t.saved[0]!.ideas[0]!.title, "Bread up now");

  // ---- a picture is made small before it is sent ----
  t = setup(draft({ file_path: `org/${ORG}/thing.png`, file_name: "thing.png", file_kind: "picture" }), { ...answer, material: "A round red tin that costs $9" });
  t.files.set(`org/${ORG}/thing.png`, await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#a33" } }).png().toBuffer());
  await t.run();
  const f = t.sent[0]!.files![0]!;
  const meta = await sharp(Buffer.from(f.base64, "base64")).metadata();
  assert.deepEqual([f.contentType, meta.width, meta.height], ["image/jpeg", 1024, 512]);
  assert.equal(t.saved[0]!.material, "A round red tin that costs $9");

  // ---- files that cannot be used: a reason, and no charge ----
  const pdf = (pages: number) => Buffer.from("%PDF-1.4\n" + "<< /Type /Page >>\n".repeat(pages));
  for (const [file, kind, says] of [[pdf(21), "pdf", /too long/], [Buffer.from("not a picture"), "picture", /could not be read/], [null, "pdf", /could not be opened/]] as const) {
    t = setup(draft({ file_path: "org/x/f", file_kind: kind }));
    if (file) t.files.set("org/x/f", file);
    await assert.rejects(t.run());
    assert.match(t.failed[0]!, says);
    assert.match(t.failed[0]!, /Nothing was charged/);
    assert.deepEqual(t.bill, []);
  }
  t = setup(draft({ file_path: "org/x/f", file_kind: "pdf", file_name: "menu.pdf" }));
  t.files.set("org/x/f", pdf(3));
  await t.run();
  assert.equal(t.sent[0]!.files![0]!.contentType, "application/pdf");

  // new ideas from the same PDF go by what was read, and do not pay for its pages again
  t = setup(draft({ file_path: "org/x/f", file_kind: "pdf", file_name: "menu.pdf", material: "Rye bread, $7", notes: ["Shorter"] }), { ...answer, ideas: [{ ...idea, title: "Rye bread for $7" }, idea, idea] });
  await t.run();
  assert.equal(t.sent[0]!.files, undefined);
  assert.match(t.sent[0]!.user, /Rye bread, \$7/);
  assert.equal(t.saved[0]!.material, "Rye bread, $7");
  assert.equal(t.saved[0]!.ideas[0]!.title, "Rye bread for $7");

  // ---- an answer that cannot be used: asked once more, then a reason and no charge ----
  t = setup(draft(), { ideas: [] });
  await assert.rejects(t.run());
  assert.equal(t.sent.length, 2);
  assert.deepEqual(t.bill, ["reserve", "release"]);
  assert.equal(t.failed.length, 1);

  // ---- never twice, and never for another workspace ----
  t = setup(draft({ status: "ready" }));
  assert.deepEqual((await t.run()).output, { draftId: "d1", skipped: true });
  assert.equal(t.sent.length, 0);
  t = setup(draft());
  await assert.rejects(t.run({ org_id: "33333333-3333-3333-3333-333333333333" }), (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND");
  await assert.rejects(t.run({ brand_id: "33333333-3333-3333-3333-333333333333" }), (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND");
  console.log("create ideas job: ok");
})();
