import assert from "node:assert/strict";
import sharp from "sharp";
import { AppError, buildBrandContext, fullCaption, getStudioStyle, type BrandContext } from "@growth-os/shared";
import { ProviderFailure, type CreditLedger, type GatewayDeps, type ImageDeps, type ImageProvider } from "@growth-os/ai";
import type { StudioJob } from "@growth-os/db";
import { studioBriefHandler, studioGenerateHandler } from "../src/studio/handlers";
import type { StudioChain, StudioStore } from "../src/studio/store";
import type { ObjectStore } from "../src/r2";
import type { HandlerContext, JobRow } from "../src/runner";

const quietLog = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";

function brandCtx(): BrandContext {
  return buildBrandContext({
    brand: { id: BRAND, org_id: ORG, name: "Acme Robotics", status: "active", created_at: "", updated_at: "" },
    profile: { only_cite_approved_facts: true } as never,
    kit: { colors: { primary: "#FF5500", secondary: "#0055FF", accent: "#FFAA00", background: "#101010", text: "#FFFFFF" } } as never,
    facts: [{ id: "f1", org_id: ORG, brand_id: BRAND, statement: "Cuts changeover time by 5 hours per week", source: null, approved: true, created_at: "", updated_at: "" }],
  });
}

function studioRow(over: Partial<StudioJob> = {}): StudioJob {
  return {
    id: "studio-1",
    org_id: ORG,
    brand_id: BRAND,
    job_id: "job-1",
    status: "drafting",
    post_type: "single",
    source_kind: "topic",
    source_ref: {},
    topic: "Faster changeovers",
    platform: "instagram",
    aspect_ratio: "4:5",
    style_id: "editorial-photo",
    model: "gpt-image-2.6-flare",
    variant_count: 2,
    slide_count: null,
    reference_media_path: null,
    reference_use: "look",
    copy: {},
    versions: [],
    look: {},
    plan_post_id: null,
    subject: null,
    poster_line: null,
    image_prompt: null,
    slides: [],
    outputs: [],
    content_item_id: null,
    error_message: null,
    cost_credits: 0,
    batch_id: null,
    auto_mode: null,
    created_by: "user-1",
    created_at: "",
    updated_at: "",
    ...over,
  };
}

class MemStore implements StudioStore {
  rows = new Map<string, StudioJob>();
  assets: string[] = [];
  logo: string | null = null;
  constructor(row: StudioJob) {
    this.rows.set(row.id, row);
  }
  row() {
    return [...this.rows.values()][0]!;
  }
  async getStudio(id: string, orgId: string) {
    const r = this.rows.get(id);
    return r && r.org_id === orgId ? structuredClone(r) : null;
  }
  async getStudioByJob(jobId: string, orgId: string) {
    return structuredClone([...this.rows.values()].find((r) => r.job_id === jobId && r.org_id === orgId) ?? null);
  }
  async loadBrandContext() {
    return brandCtx();
  }
  async workspaceLook() {
    return null;
  }
  async sourceText() {
    return null;
  }
  asked: Awaited<ReturnType<StudioStore["request"]>> = null;
  async request() {
    return this.asked;
  }
  async saveBrief(id: string, _o: string, b: Parameters<StudioStore["saveBrief"]>[2]) {
    Object.assign(this.rows.get(id)!, { status: "draft_ready", ...b });
  }
  async saveProgress(id: string, _o: string, p: Parameters<StudioStore["saveProgress"]>[2]) {
    Object.assign(this.rows.get(id)!, p);
  }
  async finish(id: string, _o: string, p: Parameters<StudioStore["finish"]>[2]) {
    const r = this.rows.get(id)!;
    r.status = p.status;
    r.error_message = p.error_message ?? null;
    r.cost_credits += p.add_credits;
    if (p.outputs) r.outputs = p.outputs;
    if (p.slides) r.slides = p.slides;
  }
  async fail(id: string, _o: string, message: string) {
    const r = this.rows.get(id)!;
    if (r.status === "drafting" || r.status === "generating") Object.assign(r, { status: "failed", error_message: message });
  }
  notes: string[] = [];
  async note(_id: string, _o: string, message: string) {
    this.notes.push(message);
  }
  async logoKey() {
    return this.logo;
  }
  async recordAsset(a: { path: string }) {
    this.assets.push(a.path);
  }
}

function memObjects(): ObjectStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    async get(k) {
      const f = files.get(k);
      if (!f) throw new AppError("NOT_FOUND", "missing", 404);
      return f;
    },
    async put(k, b) {
      files.set(k, b);
    },
    async signedGet(k) {
      return `https://signed/${k}`;
    },
  };
}

function ledger() {
  const log: string[] = [];
  const reserved = new Map<string, number>();
  const l: CreditLedger = {
    async reserve({ jobId, credits }) {
      reserved.set(jobId, credits);
      log.push(`reserve:${credits}`);
    },
    async settle({ actualCredits }) {
      log.push(`settle:${actualCredits}`);
    },
    async release() {
      log.push("release");
    },
  };
  return { l, log };
}

const costs = { get: async (model: string) => ({ model, unit: model.includes("image") ? "per_image" : "per_1k_tokens", usdPerUnit: model.includes("image") ? 0.011 : 0.0006 }) };

function textGateway(reply: () => unknown) {
  const { l, log } = ledger();
  const d: GatewayDeps = {
    ledger: l,
    usage: { record: async () => {} },
    costs,
    providerFor: () => ({ generate: async () => ({ text: JSON.stringify(reply()), inputTokens: 500, outputTokens: 300 }) }),
    sleep: async () => {},
  };
  return { d, log };
}

const pngSquare = () => sharp({ create: { width: 1024, height: 1536, channels: 3, background: "#336699" } }).png().toBuffer();

function imageDeps(script: Array<"ok" | ProviderFailure>) {
  const { l, log } = ledger();
  const prompts: string[] = [];
  const provider: ImageProvider = {
    async generate(req) {
      prompts.push(req.prompt);
      const next = script.shift() ?? "ok";
      if (next instanceof ProviderFailure) throw next;
      return { data: new Uint8Array(await pngSquare()), mimeType: "image/png" };
    },
  };
  const d: ImageDeps = { ledger: l, usage: { record: async () => {} }, costs, imageProviderFor: () => provider, sleep: async () => {} };
  return { d, log, prompts: () => prompts };
}

function ctxFor(job: Partial<JobRow>): HandlerContext {
  return {
    job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind: "studio.brief", status: "running", input_ref: {}, created_by: "user-1", ...job },
    heartbeat: async () => {},
  };
}

const SUBJECT = "A robotic arm resting beside a tidy workbench in a quiet factory at dawn.";

async function main() {
  // ---- brief: copy + subject; art direction and palette are added by code --------------------------------
  {
    const store = new MemStore(studioRow());
    const g = textGateway(() => ({ hook: "Changeovers in minutes. 300% faster.", body: "Our robots cut changeover time by 5 hours per week.", hashtags: ["robots"], cta: "Book a demo", subject: SUBJECT, poster_line: "", slides: [] }));
    const r = await studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    const row = store.row();
    assert.equal(row.status, "draft_ready");
    assert.ok(row.image_prompt!.startsWith(SUBJECT), "the subject leads the image prompt");
    assert.ok(row.image_prompt!.includes(getStudioStyle("editorial-photo")!.direction), "the look's direction is added word for word");
    assert.ok(row.image_prompt!.includes("#FF5500"), "the brand's own palette is used");
    assert.ok(!row.copy.hook!.includes("300%"), "an invented statistic is cut from the copy");
    assert.ok(row.copy.body!.includes("5 hours per week"), "an approved fact stays");
    assert.ok((r.costCredits ?? 0) >= 1, "the brief is metered");
  }

  // ---- brief for a typeset look: a poster line with an invented number is dropped -------------------------
  {
    const store = new MemStore(studioRow({ style_id: "typographic-poster" }));
    const g = textGateway(() => ({ hook: "Faster", body: "b", hashtags: [], cta: "", subject: SUBJECT, poster_line: "10x faster changeovers", slides: [] }));
    await studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    assert.ok(!store.row().poster_line, "the poster line with 10x is not used");
    assert.match(store.row().image_prompt!, /Use no words at all/);
  }

  // ---- one idea for several platforms: each version is saved with its own words, checked and short enough ----
  {
    const versions: StudioJob["versions"] = [{ platform: "linkedin", aspect_ratio: "1:1" }, { platform: "x", aspect_ratio: "4:5" }];
    const store = new MemStore(studioRow({ versions }));
    const long = Array.from({ length: 12 }, (_, i) => `Sentence number ${"abcdefghijkl"[i]} goes here now.`).join(" ");
    const g = textGateway(() => ({
      hook: "Hook", body: "Body", hashtags: [], cta: "", subject: SUBJECT, poster_line: "", slides: [],
      versions: { linkedin: { hook: "A lesson. 300% faster.", body: "For people at work.", hashtags: ["a"], cta: "Book a demo" }, x: { hook: "Sharp", body: long, hashtags: ["a", "b"], cta: "Book" } },
    }));
    await studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    const [li, x] = store.row().versions;
    assert.deepEqual(li, { platform: "linkedin", aspect_ratio: "1:1", hook: "A lesson.", body: "For people at work.", hashtags: ["#a"], cta: "Book a demo" }, "an invented figure is cut there too");
    assert.ok(fullCaption(x!).length <= 280 && x!.hook === "Sharp" && x!.body!.endsWith("."), "the post for X fits, in whole sentences");
    assert.match(store.row().image_prompt!, /Keep everything that matters near the middle/, "the picture is also cut to a square");
  }
  {
    const store = new MemStore(studioRow({ versions: [{ platform: "linkedin", aspect_ratio: "1:1" }] }));
    const g = textGateway(() => ({ hook: "Hook", body: "Body", hashtags: [], cta: "", subject: SUBJECT, poster_line: "", slides: [] }));
    await assert.rejects(studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({})));
    assert.equal(store.row().status, "failed", "a missing version is not passed over in silence");
    assert.ok(g.log.includes("release"));
  }

  // ---- from the Create screen: what was asked goes along, its numbers count, and the attached thing is shown ----
  {
    const store = new MemStore(studioRow({ reference_media_path: `org/${ORG}/thing.jpg`, reference_use: "show" }));
    store.asked = { text: "They asked for: 20% off on Sunday", given: "20% off on Sunday" };
    const g = textGateway(() => ({ hook: "20% off on Sunday. 90% love it.", body: "Body", hashtags: [], cta: "", subject: SUBJECT, poster_line: "", slides: [] }));
    await studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    assert.equal(store.row().copy.hook, "20% off on Sunday.", "their own number stays, an invented one goes");
    assert.match(store.row().image_prompt!, /Show the item from the attached picture as it is/);
    assert.doesNotMatch(store.row().image_prompt!, /example of the look only/);
  }

  // ---- a look in their own words -----------------------------------------------------------------------------
  {
    const look = { direction: "Flat pastel film still, even light, centred framing, matte surface.", avoid: "clutter", has_words: false, brand_colours: false };
    const reply = (extra = {}) => textGateway(() => ({ hook: "Hook", body: "Body", hashtags: [], cta: "", subject: SUBJECT, poster_line: "Not wanted", slides: [], ...extra }));
    const typed = new MemStore(studioRow({ style_id: "own", look: { text: "pastel, like an old film" } }));
    await studioBriefHandler({ store: typed, gateway: reply({ look }).d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    assert.deepEqual(typed.row().look, { text: "pastel, like an old film", direction: look.direction, avoid: "clutter", renders_text: false, brand_colours: false });
    assert.ok(typed.row().image_prompt!.includes(look.direction) && !typed.row().image_prompt!.includes("#FF5500"), "their look, without the brand's colours");
    assert.equal(typed.row().poster_line, "", "no words in the picture when none were asked for");

    const words = new MemStore(studioRow({ style_id: "own", look: { text: "big bold words" }, versions: [{ platform: "linkedin", aspect_ratio: "1:1" }] }));
    await studioBriefHandler({ store: words, gateway: reply({ look: { ...look, has_words: true }, versions: { linkedin: { body: "B" } } }).d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    assert.equal(words.row().versions[0]!.aspect_ratio, "4:5", "a picture made of words is not cut");
    assert.equal(words.row().poster_line, "Not wanted");

    const none = new MemStore(studioRow({ style_id: "own" }));
    await assert.rejects(studioBriefHandler({ store: none, gateway: reply().d, model: "gpt-6-luna", log: quietLog })(ctxFor({})), undefined, "left to the AI, so the AI must choose one");

    const picture = new MemStore(studioRow({ style_id: "own", reference_media_path: `org/${ORG}/x.jpg` }));
    await studioBriefHandler({ store: picture, gateway: reply().d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    assert.deepEqual(picture.row().look, {}, "an example picture needs no words");
    assert.match(picture.row().image_prompt!, /example of the look only.*same medium, lighting/s);
  }

  // ---- brief failure is written to the studio row --------------------------------------------------------
  {
    const store = new MemStore(studioRow());
    const g = textGateway(() => ({ hook: "x", body: "y", hashtags: [], cta: "", subject: "The Acme logo on a wall.", poster_line: "", slides: [] }));
    await assert.rejects(studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({})));
    assert.equal(store.row().status, "failed");
    assert.ok(store.row().error_message);
    assert.ok(g.log.includes("release"), "nothing charged for a failed brief");
  }

  // ---- a brief that was already written is not redone -------------------------------------------------------
  {
    const store = new MemStore(studioRow({ status: "draft_ready" }));
    const g = textGateway(() => ({}));
    const r = await studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    assert.deepEqual(r.output, { studioJobId: "studio-1", skipped: true });
    assert.equal(g.log.length, 0);
  }

  // ---- generate: two variants, exact ratio, logo stamped, stored under the brand's folder ------------------
  {
    const store = new MemStore(studioRow({ status: "generating", image_prompt: `${SUBJECT} Editorial photography.` }));
    const objects = memObjects();
    const logo = await sharp({ create: { width: 400, height: 120, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer();
    store.logo = `org/${ORG}/brand/${BRAND}/logo.png`;
    objects.files.set(store.logo, logo);
    const im = imageDeps(["ok", "ok"]);
    const r = await studioGenerateHandler({ store, images: im.d, objects, log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    const row = store.row();
    assert.equal(row.status, "done");
    assert.equal(row.outputs.length, 2);
    for (const o of row.outputs) {
      assert.ok(o.path.startsWith(`org/${ORG}/brand/${BRAND}/studio/studio-1/`), "stored under the brand's own folder");
      assert.ok(objects.files.has(o.path) && objects.files.has(o.raw_path) && objects.files.has(o.thumb_path));
      assert.equal(o.stamped, true);
      assert.ok(Math.abs(o.width / o.height - 0.8) < 0.01, `cropped to 4:5 (${o.width}x${o.height})`);
      assert.ok(Math.max(o.width, o.height) <= 2160);
    }
    assert.notDeepEqual(objects.files.get(row.outputs[0]!.path), objects.files.get(row.outputs[0]!.raw_path), "the branded copy differs from the original");
    assert.equal(store.assets.length, 2, "each image is recorded for storage accounting");
    assert.deepEqual(im.log.map((x) => x.split(":")[0]), ["reserve", "settle"]);
    assert.equal(row.cost_credits, r.costCredits);
  }

  // ---- Stop pressed after the first of two pictures: it is kept and paid for, the second is never asked for -----
  {
    const store = new MemStore(studioRow({ status: "generating", image_prompt: `${SUBJECT} Photo.` }));
    const im = imageDeps(["ok", "ok"]);
    let asked = 0;
    const ctx = { ...ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }), stopIfAsked: async () => { if (asked++ > 0) throw new AppError("STOPPED", "You stopped this.", 409); } };
    await studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctx);
    assert.equal(im.prompts().length, 1);
    assert.equal(store.row().outputs.length, 1);
    assert.equal(store.row().status, "done");
    assert.match(store.row().error_message ?? "", /You stopped this/);
    assert.deepEqual(im.log.map((x) => x.split(":")[0]), ["reserve", "settle"]);
  }

  // ---- a designed post: the words are written with it, the artwork carries none, and no invented figure gets on it ----
  {
    const store = new MemStore(studioRow({ style_id: "typographic-poster", design: { layout: "headline" } }));
    const design = { eyebrow: "New", headline: "Changeovers in minutes", accent: "in minutes", subline: "Ten times faster: 300% more.", points: ["Set up once", "Run all day", "Rest easy"], button: "Book a demo" };
    const g = textGateway(() => ({ hook: "Faster", body: "b", hashtags: [], cta: "", subject: SUBJECT, poster_line: "", slides: [], design }));
    await studioBriefHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(ctxFor({}));
    const saved = store.row().design!;
    assert.equal(saved.layout, "headline");
    assert.equal(saved.headline, "Changeovers in minutes");
    assert.equal(saved.accent, "in minutes");
    assert.equal(saved.subline, "", "a line with an unapproved figure is left off");
    assert.equal(saved.points!.length, 3);
    assert.match(store.row().image_prompt!, /simple, even, uncluttered background/);
    assert.match(store.row().image_prompt!, /lettering or words/, "even a look made of type draws no words");
  }

  // ---- drawing a designed post, then changing its words for free -------------------------------------------------
  {
    const words = { layout: "headline", eyebrow: "", headline: "A calm week", accent: "", subline: "", points: [], button: "" };
    const store = new MemStore(studioRow({ status: "generating", image_prompt: `${SUBJECT} Photo.`, variant_count: 1, design: words, versions: [{ platform: "linkedin", aspect_ratio: "1:1" }] }));
    const objects = memObjects();
    const drawn: string[] = [];
    const compose = async (a: { ratio: string; design: { headline: string } }) => {
      drawn.push(`${a.ratio} ${a.design.headline}`);
      return sharp({ create: { width: 800, height: a.ratio === "1:1" ? 800 : 1000, channels: 3, background: "#101010" } }).jpeg().toBuffer();
    };
    const im = imageDeps(["ok"]);
    const r = await studioGenerateHandler({ store, images: im.d, objects, log: quietLog, compose })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    const first = store.row().outputs[0]!;
    assert.deepEqual(drawn, ["4:5 A calm week", "1:1 A calm week"]);
    assert.deepEqual([first.width, first.height], [800, 1000]);
    assert.ok(first.fits?.["1:1"] && objects.files.has(first.raw_path) && objects.files.has(first.path));
    assert.notDeepEqual(objects.files.get(first.raw_path), objects.files.get(first.path), "the artwork is kept without the words");
    assert.ok((r.costCredits ?? 0) > 0);

    // new words: the same artwork, nothing bought, nothing charged
    const artwork = objects.files.get(first.raw_path)!;
    store.row().design = { ...words, headline: "A quieter week" };
    store.row().status = "generating";
    drawn.length = 0;
    const again = await studioGenerateHandler({ store, images: im.d, objects, log: quietLog, compose })(
      ctxFor({ id: "job-1", kind: "studio.generate", input_ref: { studio_job_id: "studio-1", compose: true } }),
    );
    assert.equal(im.prompts().length, 1, "no second picture is asked for");
    assert.equal(again.costCredits ?? 0, 0);
    assert.deepEqual(drawn, ["4:5 A quieter week", "1:1 A quieter week"]);
    assert.equal(store.row().status, "done");
    assert.equal(store.row().outputs.length, 1);
    assert.ok(objects.files.get(store.row().outputs[0]!.raw_path)!.length > 0 && artwork.length > 0);
  }

  // ---- the other platforms' shapes are cut from the same picture: one purchase, more files ----------------------
  {
    const store = new MemStore(studioRow({
      status: "generating", image_prompt: `${SUBJECT} Photo.`, variant_count: 1,
      versions: [{ platform: "linkedin", aspect_ratio: "1:1" }, { platform: "facebook", aspect_ratio: "1:1" }, { platform: "x", aspect_ratio: "4:5" }],
    }));
    const objects = memObjects();
    store.logo = `org/${ORG}/brand/${BRAND}/logo.png`;
    objects.files.set(store.logo, await sharp({ create: { width: 400, height: 120, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer());
    const im = imageDeps(["ok"]);
    await studioGenerateHandler({ store, images: im.d, objects, log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    const o = store.row().outputs[0]!;
    assert.equal(im.prompts().length, 1, "one picture is bought");
    assert.deepEqual(Object.keys(o.fits ?? {}), ["1:1"], "one square for both platforms, none for the shape it already has");
    const sq = o.fits!["1:1"]!;
    assert.equal(sq.width, sq.height);
    assert.ok(sq.path.startsWith(`org/${ORG}/brand/${BRAND}/studio/studio-1/`) && objects.files.has(sq.path) && objects.files.has(sq.thumb_path));
    const corner = await sharp(objects.files.get(sq.path)!).extract({ left: 60, top: 50, width: 1, height: 1 }).raw().toBuffer();
    assert.ok(corner[0]! > 240, "the logo is put on the cut picture, not cut off");
    assert.equal(store.assets.length, 2, "both files count towards storage");
  }

  // ---- storage that refuses files stops the job BEFORE any picture is bought -----------------------------------
  for (const [refuse, expected] of [["write-check", /not accepting new files, so no picture was made \(AccessDenied\)/], [".jpg", /made but could not be saved \(AccessDenied\)/]] as const) {
    const store = new MemStore(studioRow({ status: "generating", variant_count: 1, image_prompt: `${SUBJECT} Photo.` }));
    const objects = memObjects();
    const put = objects.put.bind(objects);
    objects.put = async (key, body, type) => {
      if (key.includes(refuse)) throw Object.assign(new Error("Access Denied"), { name: "AccessDenied" });
      return put(key, body, type);
    };
    const im = imageDeps(["ok"]);
    await assert.rejects(studioGenerateHandler({ store, images: im.d, objects, log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } })), expected);
    assert.match(store.row().error_message!, expected);
    assert.equal(im.log.some((x) => x.startsWith("reserve")), refuse === ".jpg", "no reservation when storage is checked first");
    assert.ok(!im.log.some((x) => x.startsWith("settle")), "nothing is charged");
  }

  // ---- no logo uploaded: the picture is kept, marked unstamped ------------------------------------------------
  {
    const store = new MemStore(studioRow({ status: "generating", variant_count: 1, image_prompt: `${SUBJECT} Photo.` }));
    const im = imageDeps(["ok"]);
    await studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    assert.equal(store.row().outputs[0]!.stamped, false);
  }

  // ---- carousel: one slide fails, the rest are kept and only they are charged ---------------------------------
  const slides = [0, 1, 2].map((idx) => ({ idx, title: `S${idx}`, caption: "c", subject: SUBJECT, image_prompt: `${SUBJECT} slide ${idx}`, status: "pending" as const, error: null, output: null }));
  {
    const store = new MemStore(studioRow({ status: "generating", post_type: "carousel", slide_count: 3, variant_count: 1, slides }));
    const im = imageDeps(["ok", new ProviderFailure("refused safety", 400, false), "ok"]);
    await studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    const row = store.row();
    assert.equal(row.status, "done");
    assert.deepEqual(row.slides.map((s) => s.status), ["done", "failed", "done"]);
    assert.match(row.slides[1]!.error!, /safety rules/);
    assert.match(row.error_message!, /charged only for the ones/);
    const settled = im.log.find((x) => x.startsWith("settle"))!;
    assert.equal(settled, "settle:4", "2 images at about 1.5 credits each, rounded up once");
  }

  // ---- every image fails: the studio row fails and the reservation is released ---------------------------------
  {
    const store = new MemStore(studioRow({ status: "generating", variant_count: 2, image_prompt: `${SUBJECT} Photo.` }));
    const im = imageDeps([new ProviderFailure("no", 400, false), new ProviderFailure("no", 400, false)]);
    await assert.rejects(studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } })), /Nothing was charged/);
    assert.equal(store.row().status, "failed");
    assert.ok(im.log.includes("release"));
  }

  // ---- redoing one carousel slide that fails again keeps the carousel usable and costs nothing ------------------
  {
    const done = slides.map((s) => ({ ...s, status: "done" as const, output: { path: "p", raw_path: "r", thumb_path: "t", width: 1, height: 1, stamped: true } }));
    const store = new MemStore(studioRow({ status: "generating", post_type: "carousel", slide_count: 3, variant_count: 1, slides: done }));
    const im = imageDeps([new ProviderFailure("no", 400, false)]);
    await studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1", slide: 1 } }));
    const row = store.row();
    assert.equal(row.status, "done");
    assert.deepEqual(row.slides.map((s) => s.status), ["done", "failed", "done"]);
    assert.equal(im.log.find((x) => x.startsWith("settle")), "settle:0");
  }

  // ---- a job that no longer owns the studio row does nothing ------------------------------------------------------
  {
    const store = new MemStore(studioRow({ status: "generating", job_id: "another-job", image_prompt: "x".repeat(20) }));
    const im = imageDeps(["ok"]);
    const r = await studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    assert.equal((r.output as { skipped?: boolean }).skipped, true);
    assert.equal(im.log.length, 0);
  }

  // ---- another workspace's studio row is never touched ------------------------------------------------------------
  {
    const store = new MemStore(studioRow({ status: "generating", org_id: "99999999-9999-9999-9999-999999999999", image_prompt: "x".repeat(20) }));
    const im = imageDeps(["ok"]);
    await assert.rejects(studioGenerateHandler({ store, images: im.d, objects: memObjects(), log: quietLog })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } })), /could not be found/);
    assert.equal(im.log.length, 0);
  }

  // ---- weekly batch: each finished step starts the next one -------------------------------------------------------
  const chainSpy = (fail = false) => {
    const calls: string[] = [];
    const chain: StudioChain = {
      async startGenerate(s) {
        calls.push(`generate:${s.id}`);
        if (fail) throw new Error("You do not have enough credits for this.");
      },
      async autoSave(id) {
        calls.push(`save:${id}`);
      },
    };
    return { chain, calls };
  };
  const briefReply = () => ({ hook: "Hook", body: "Body", hashtags: [], cta: "", subject: SUBJECT, poster_line: "", slides: [] });
  {
    const store = new MemStore(studioRow({ auto_mode: "images", batch_id: "batch-1" }));
    const c = chainSpy();
    await studioBriefHandler({ store, gateway: textGateway(briefReply).d, model: "gpt-6-luna", log: quietLog, chain: c.chain })(ctxFor({}));
    assert.deepEqual(c.calls, ["generate:studio-1"], "an images batch item starts its picture after the brief");
  }
  {
    const store = new MemStore(studioRow({ auto_mode: "caption", batch_id: "batch-1" }));
    const c = chainSpy();
    await studioBriefHandler({ store, gateway: textGateway(briefReply).d, model: "gpt-6-luna", log: quietLog, chain: c.chain })(ctxFor({}));
    assert.deepEqual(c.calls, ["save:studio-1"], "a captions-only item is saved straight after the brief");
  }
  {
    const store = new MemStore(studioRow({ auto_mode: "images", batch_id: "batch-1" }));
    const c = chainSpy(true);
    const r = await studioBriefHandler({ store, gateway: textGateway(briefReply).d, model: "gpt-6-luna", log: quietLog, chain: c.chain })(ctxFor({}));
    assert.equal(store.row().status, "draft_ready", "the brief is kept when the picture cannot start");
    assert.ok((r.costCredits ?? 0) >= 1);
    assert.match(store.notes[0]!, /caption is ready but the picture was not started: You do not have enough credits/);
  }
  {
    const store = new MemStore(studioRow());
    const c = chainSpy();
    await studioBriefHandler({ store, gateway: textGateway(briefReply).d, model: "gpt-6-luna", log: quietLog, chain: c.chain })(ctxFor({}));
    assert.deepEqual(c.calls, [], "a normal studio job is never chained");
  }
  {
    const store = new MemStore(studioRow({ status: "generating", variant_count: 1, image_prompt: `${SUBJECT} Photo.`, auto_mode: "images", batch_id: "batch-1" }));
    const c = chainSpy();
    await studioGenerateHandler({ store, images: imageDeps(["ok"]).d, objects: memObjects(), log: quietLog, chain: c.chain })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } }));
    assert.deepEqual(c.calls, ["save:studio-1"], "a finished batch picture is saved to content");
  }
  {
    const store = new MemStore(studioRow({ status: "generating", variant_count: 1, image_prompt: `${SUBJECT} Photo.`, auto_mode: "images", batch_id: "batch-1" }));
    const c = chainSpy();
    await assert.rejects(studioGenerateHandler({ store, images: imageDeps([new ProviderFailure("no", 400, false)]).d, objects: memObjects(), log: quietLog, chain: c.chain })(ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1" } })));
    assert.deepEqual(c.calls, [], "a failed picture is never saved");
  }
  // ---- changing one picture: made from that picture, added beside it, one picture paid for ----------------------
  {
    const old = { path: "org/a.jpg", raw_path: "org/a-raw.jpg", thumb_path: "org/a-thumb.jpg", width: 10, height: 10 };
    const row = () => studioRow({ status: "generating", variant_count: 2, image_prompt: `${SUBJECT} Photo.`, outputs: [old], cost_credits: 13, auto_mode: "images", batch_id: "batch-1" });
    const job = (from: number) => ctxFor({ kind: "studio.generate", input_ref: { studio_job_id: "studio-1", change: { note: "Brighter", was: "done", from } } });

    let store = new MemStore(row());
    const objects = memObjects();
    objects.files.set(old.raw_path, await pngSquare());
    let im = imageDeps(["ok"]);
    const references: unknown[] = [];
    const real = im.d.imageProviderFor("x");
    im.d.imageProviderFor = () => ({ generate: async (req) => (references.push(req.reference), real.generate(req)) });
    const c = chainSpy();
    await studioGenerateHandler({ store, images: im.d, objects, log: quietLog, chain: c.chain })(job(0));
    assert.equal(im.prompts().length, 1, "one picture, whatever the post first made");
    assert.match(im.prompts()[0]!, /Make only this change: Brighter/);
    assert.ok(references[0], "the picture itself goes along, without the logo");
    assert.equal(store.row().outputs.length, 2);
    assert.deepEqual(store.row().outputs[0], old, "the earlier picture is kept");
    assert.equal(store.row().status, "done");
    assert.deepEqual(c.calls, [], "a changed picture is chosen by a person, never saved by itself");

    // it cannot be made: the post keeps its pictures, with the reason, and nothing is charged
    store = new MemStore(row());
    im = imageDeps([new ProviderFailure("no", 400, false)]);
    await assert.rejects(studioGenerateHandler({ store, images: im.d, objects, log: quietLog })(job(0)));
    assert.equal(store.row().status, "done");
    assert.match(store.row().error_message!, /Nothing was charged/);
    assert.equal(store.row().outputs.length, 1);
    assert.deepEqual(im.log.map((x) => x.split(":")[0]), ["reserve", "release"]);

    // a picture that is not there buys nothing
    store = new MemStore(row());
    im = imageDeps(["ok"]);
    await assert.rejects(studioGenerateHandler({ store, images: im.d, objects, log: quietLog })(job(5)));
    assert.equal(store.row().status, "done");
    assert.deepEqual(im.log, []);
  }
}

main().then(() => process.stdout.write("✓ studio worker tests PASSED\n"));
