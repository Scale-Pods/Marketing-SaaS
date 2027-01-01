import assert from "node:assert/strict";
import { join } from "node:path";
import sharp from "sharp";
import { AppError, buildBrandContext } from "@growth-os/shared";
import type { CreditLedger, GatewayDeps } from "@growth-os/ai";
import { carouselOutlineHandler, carouselRenderHandler } from "../src/render/handlers";
import type { CarouselRenderer } from "../src/render/carousel";
import type { CarouselOutputs, CarouselRow, CarouselStore } from "../src/render/store";
import type { ObjectStore } from "../src/r2";
import type { HandlerContext, JobRow } from "../src/runner";

const quietLog = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";
const fontsDir = join(__dirname, "..", "assets", "fonts");

const outline = [
  { type: "cover", eyebrow: "", headline: "Brew better", subhead: "" },
  { type: "step", label: "", heading: "Grind fresh", items: [{ heading: "Burr grinder", body: "" }] },
  { type: "cta", eyebrow: "", headline: "Try it", action: "Book a tasting" },
];

function row(over: Partial<CarouselRow> = {}): CarouselRow {
  return { id: "car-1", org_id: ORG, brand_id: BRAND, job_id: "job-1", status: "drafting", source_kind: "topic", source_ref: {}, plan_post_id: null, topic: "Coffee", platform: "instagram", versions: [], aspect_ratio: "4:5", slide_count: 3, outline: [], exports: ["png"], created_by: "u", ...over };
}

class MemStore implements CarouselStore {
  r: CarouselRow;
  copy: unknown = null;
  outputs: CarouselOutputs | null = null;
  failed: string | null = null;
  progressLog: string[] = [];
  logo: string | null = null;
  constructor(r: CarouselRow) {
    this.r = r;
  }
  async getByJob(jobId: string, orgId: string) {
    return this.r.job_id === jobId && this.r.org_id === orgId ? structuredClone(this.r) : null;
  }
  async get(id: string, orgId: string) {
    return this.r.id === id && this.r.org_id === orgId ? structuredClone(this.r) : null;
  }
  async loadBrandContext() {
    return buildBrandContext({
      brand: { id: BRAND, org_id: ORG, name: "Northwind Coffee", status: "active", created_at: "", updated_at: "" },
      profile: { only_cite_approved_facts: true } as never,
    });
  }
  async sourceText() {
    return null;
  }
  asked: Awaited<ReturnType<CarouselStore["request"]>> = null;
  async request() {
    return this.asked;
  }
  async logoKey() {
    return this.logo;
  }
  async saveOutline(_id: string, _o: string, o: unknown[], copy: unknown, versions: CarouselRow["versions"]) {
    Object.assign(this.r, { status: "draft_ready", outline: o, versions });
    this.copy = copy;
  }
  async progress(_id: string, _o: string, p: { done: number; total: number; stage: string }) {
    this.progressLog.push(`${p.stage}:${p.done}/${p.total}`);
  }
  async finish(_id: string, _o: string, outputs: CarouselOutputs) {
    this.r.status = "done";
    this.outputs = outputs;
  }
  async fail(_id: string, _o: string, message: string) {
    if (this.r.status === "drafting" || this.r.status === "rendering") {
      this.r.status = "failed";
      this.failed = message;
    }
  }
}

function objects(): ObjectStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return { files, get: async (k) => files.get(k) ?? Promise.reject(new AppError("NOT_FOUND", "missing", 404)), put: async (k, b) => void files.set(k, b), signedGet: async (k) => k };
}

function gateway(reply: unknown) {
  const log: string[] = [];
  const ledger: CreditLedger = { reserve: async () => void log.push("reserve"), settle: async () => void log.push("settle"), release: async () => void log.push("release") };
  const d: GatewayDeps = {
    ledger,
    usage: { record: async () => {} },
    costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0006 }) },
    providerFor: () => ({ generate: async () => ({ text: JSON.stringify(reply), inputTokens: 400, outputTokens: 400 }) }),
    sleep: async () => {},
  };
  return { d, log };
}

const png = () => sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#222" } }).png().toBuffer();
function fakeRenderer(fail = false): CarouselRenderer & { calls: number } {
  const r = {
    calls: 0,
    async render(a: Parameters<CarouselRenderer["render"]>[0]) {
      r.calls++;
      if (fail) throw new Error("chrome crashed");
      const slides = [];
      for (let i = 0; i < a.outline.length; i++) {
        slides.push({ png: await png(), ...(a.exports.includes("mp4") ? { mp4: Buffer.from("....ftypmp4") } : {}) });
        await a.onProgress?.(i + 1, a.outline.length, "slides");
      }
      return { slides, ...(a.exports.includes("pdf") ? { pdf: Buffer.from("%PDF-1.7") } : {}) };
    },
  };
  return r;
}

function job(over: Partial<JobRow> = {}): HandlerContext {
  return { job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind: "carousel.outline", status: "running", input_ref: {}, created_by: "u", ...over }, heartbeat: async () => {} };
}

async function main() {
  // ---- outline: saved for review, invented figures removed, metered -------------------------------------------------
  {
    const store = new MemStore(row());
    const g = gateway({ caption: "We grew 300% last year. Swipe for the steps.", hashtags: ["coffee"], slides: [{ ...outline[0], headline: "Brew 3x better" }, outline[1], outline[2]] });
    const r = await carouselOutlineHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(job());
    assert.equal(store.r.status, "draft_ready");
    assert.equal((store.r.outline[0] as { headline: string }).headline, "Brew better", "an invented multiplier is removed from the headline");
    assert.deepEqual(store.copy, { body: "Swipe for the steps.", hashtags: ["#coffee"] }, "an invented figure is cut from the caption");
    assert.ok((r.costCredits ?? 0) >= 1);
    assert.deepEqual(g.log, ["reserve", "settle"]);
  }
  {
    const store = new MemStore(row({ versions: [{ platform: "linkedin" }] }));
    const g = gateway({ caption: "Swipe.", hashtags: [], slides: outline, versions: { linkedin: { body: "We grew 300% last year. A longer story.", hashtags: ["a"] } } });
    await carouselOutlineHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(job());
    assert.deepEqual(store.r.versions, [{ platform: "linkedin", body: "A longer story.", hashtags: ["#a"] }], "its text for LinkedIn, checked the same way");
  }
  {
    const store = new MemStore(row());
    store.asked = { text: "They asked for: 20% off", given: "20% off" };
    const g = gateway({ caption: "Now 20% off. We grew 300% last year.", hashtags: [], slides: outline });
    await carouselOutlineHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(job());
    assert.equal((store.copy as { body: string }).body, "Now 20% off.", "a number from the Create screen is theirs to use");
  }
  {
    const store = new MemStore(row());
    const g = gateway({ slides: [outline[1], outline[0], outline[2]] });
    await assert.rejects(carouselOutlineHandler({ store, gateway: g.d, model: "gpt-6-luna", log: quietLog })(job()));
    assert.equal(store.r.status, "failed", "an unusable outline fails the row with a reason");
    assert.ok(store.failed);
    assert.ok(g.log.includes("release"), "and nothing is charged");
  }

  // ---- render: every file under the brand's folder, progress reported, free ----------------------------------------------
  {
    const store = new MemStore(row({ status: "rendering", outline, exports: ["png", "pdf", "mp4"] }));
    const o = objects();
    store.logo = `org/${ORG}/brand/${BRAND}/logo.png`;
    o.files.set(store.logo, await sharp({ create: { width: 300, height: 100, channels: 4, background: "#fff" } }).png().toBuffer());
    const renderer = fakeRenderer();
    const r = await carouselRenderHandler({ store, renderer, objects: o, fontsDir, log: quietLog })(job({ kind: "carousel.render", input_ref: { carousel_job_id: "car-1" } }));
    assert.equal(store.r.status, "done");
    assert.equal(r.costCredits, 0, "rendering costs no credits");
    const out = store.outputs!;
    assert.equal(out.slides.length, 3);
    for (const s of out.slides) {
      for (const p of [s.png_path, s.thumb_path, s.mp4_path!]) {
        assert.ok(p.startsWith(`org/${ORG}/brand/${BRAND}/carousel/car-1/`), p);
        assert.ok(o.files.has(p), `stored: ${p}`);
      }
    }
    assert.ok(out.pdf_path && o.files.has(out.pdf_path));
    assert.deepEqual(store.progressLog, ["slides:1/3", "slides:2/3", "slides:3/3"]);
  }

  // ---- an outline that breaks the rules is never rendered -----------------------------------------------------------------
  {
    const store = new MemStore(row({ status: "rendering", outline: [outline[1], outline[2]] }));
    const renderer = fakeRenderer();
    await assert.rejects(carouselRenderHandler({ store, renderer, objects: objects(), fontsDir, log: quietLog })(job({ kind: "carousel.render", input_ref: { carousel_job_id: "car-1" } })), /cannot be rendered/);
    assert.equal(renderer.calls, 0);
    assert.equal(store.r.status, "failed");
  }

  // ---- a renderer crash fails the row with a readable reason -----------------------------------------------------------------
  {
    const store = new MemStore(row({ status: "rendering", outline }));
    await assert.rejects(carouselRenderHandler({ store, renderer: fakeRenderer(true), objects: objects(), fontsDir, log: quietLog })(job({ kind: "carousel.render", input_ref: { carousel_job_id: "car-1" } })));
    assert.equal(store.r.status, "failed");
    assert.match(store.failed!, /could not be rendered\. Nothing was charged/);
    assert.ok(!store.failed!.includes("chrome crashed"), "internal details stay in the log");
  }

  // ---- a job that no longer owns the row, or another workspace's row, does nothing -------------------------------------------
  {
    const store = new MemStore(row({ status: "rendering", outline, job_id: "other" }));
    const renderer = fakeRenderer();
    const r = await carouselRenderHandler({ store, renderer, objects: objects(), fontsDir, log: quietLog })(job({ kind: "carousel.render", input_ref: { carousel_job_id: "car-1" } }));
    assert.equal((r.output as { skipped?: boolean }).skipped, true);
    assert.equal(renderer.calls, 0);
    const other = new MemStore(row({ status: "rendering", outline, org_id: "99999999-9999-9999-9999-999999999999" }));
    await assert.rejects(carouselRenderHandler({ store: other, renderer, objects: objects(), fontsDir, log: quietLog })(job({ kind: "carousel.render", input_ref: { carousel_job_id: "car-1" } })), /could not be found/);
  }
}

main().then(() => process.stdout.write("✓ carousel worker tests PASSED\n"));
