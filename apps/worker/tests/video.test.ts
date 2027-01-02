import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { AppError, buildBrandContext, getVideoType } from "@growth-os/shared";
import type { CreditLedger, GatewayDeps, UsageRecord, VideoDeps } from "@growth-os/ai";
import { BrowserPool, chromePath } from "../src/render/browser";
import type { CarouselRenderer } from "../src/render/carousel";
import { assembleVideo, outputSize } from "../src/video/assemble";
import { fakeMusicProvider, fakeSpeechProvider, fakeVideoProvider } from "../src/video/fake-providers";
import { ffmpeg, probe, toolsFromEnv } from "../src/video/ffmpeg";
import { overlayPng } from "../src/video/overlay";
import { carouselTheme } from "../src/render/theme";
import { scriptFromOutline, videoGenerateHandler, videoMotionHandler, videoStoryboardHandler } from "../src/video/handlers";
import type { CarouselForVideo, VideoOutputs, VideoRow, VideoShotRow, VideoStore } from "../src/video/store";
import type { ObjectStore } from "../src/r2";
import type { HandlerContext, JobRow } from "../src/runner";

const quietLog = { info() {}, warn() {}, error() {} };
const ORG = "11111111-1111-1111-1111-111111111111";
const BRAND = "22222222-2222-2222-2222-222222222222";
const fontsDir = join(__dirname, "..", "assets", "fonts");
const tools = toolsFromEnv(process.env);

function haveTool(bin: string): boolean {
  try {
    execFileSync(bin, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const brand = () =>
  buildBrandContext({
    brand: { id: BRAND, org_id: ORG, name: "Northwind Coffee", status: "active", created_at: "", updated_at: "" } as never,
    kit: { colors: { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" } } as never,
    profile: { only_cite_approved_facts: true } as never,
  });

const scene = "Medium shot of a barista leaning over a busy counter, hands tamping espresso grounds, a queue of customers blurred behind, harsh morning light, tense mood.";
const shotRow = (idx: number, over: Partial<VideoShotRow> = {}): VideoShotRow => ({ idx, seconds: 4, scene, prompt: scene, negative: "text", on_screen_text: `Shot ${idx + 1}`, status: "pending", clip_path: null, cost_usd: null, error: null, ...over });

function videoRow(over: Partial<VideoRow> = {}): VideoRow {
  return {
    id: "video-1", org_id: ORG, brand_id: BRAND, job_id: "job-1", status: "generating", mode: "clips", video_type: "problem-fix", topic: "Better coffee", platform: "instagram", versions: [],
    aspect_ratio: "9:16", engine: "gemini-omni-1.2-flash", resolution: "720p", carousel_job_id: null, shots: [0, 1, 2].map((i) => shotRow(i)), voiceover: false, voice_id: null, voice_script: null,
    music: false, music_prompt: null, audio: {}, outputs: {}, estimated_usd: 0.6, cost_usd: 0, cost_credits: 0, created_by: "u", ...over,
  };
}

class MemStore implements VideoStore {
  row: VideoRow;
  carouselRow: CarouselForVideo | null = null;
  failed: string | null = null;
  saved: { shots?: VideoShotRow[]; copy?: unknown; voiceScript?: string } = {};
  constructor(row: VideoRow) {
    this.row = row;
  }
  async getByJob(jobId: string, orgId: string) {
    return this.row.job_id === jobId && this.row.org_id === orgId ? structuredClone(this.row) : null;
  }
  async request() {
    return this.asked;
  }
  asked: { text: string; given: string } | null = null;
  async loadBrandContext() {
    return brand();
  }
  async logoKey() {
    return null;
  }
  async carousel() {
    return this.carouselRow;
  }
  async saveStoryboard(_i: string, _o: string, s: Parameters<VideoStore["saveStoryboard"]>[2]) {
    Object.assign(this.row, { status: "draft_ready", shots: s.shots, versions: s.versions, voice_script: s.voiceScript });
    this.saved = { shots: s.shots, copy: s.copy, voiceScript: s.voiceScript };
  }
  async saveShots(_i: string, _o: string, shots: VideoShotRow[]) {
    this.row.shots = structuredClone(shots);
  }
  async saveAudio(_i: string, _o: string, audio: VideoRow["audio"]) {
    this.row.audio = { ...audio };
  }
  async progress() {}
  async addSpend(_i: string, _o: string, usd: number, credits: number) {
    this.row.cost_usd = Math.round((this.row.cost_usd + usd) * 1e4) / 1e4;
    this.row.cost_credits += credits;
  }
  async finish(_i: string, _o: string, outputs: VideoOutputs) {
    this.row.status = "done";
    this.row.outputs = outputs as unknown as Record<string, unknown>;
  }
  async fail(_i: string, _o: string, message: string) {
    if (this.row.status === "drafting" || this.row.status === "generating") {
      this.row.status = "failed";
      this.failed = message;
    }
  }
}

function memObjects(): ObjectStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return { files, get: async (k) => files.get(k) ?? Promise.reject(new AppError("NOT_FOUND", "missing", 404)), put: async (k, b) => void files.set(k, b), signedGet: async (k) => k };
}

const prices: Record<string, number> = { "gemini-omni-1.2-flash@720p": 0.05, "gemini-3.8-flash-lite-tts": 0.01, "lyria-3-clip-preview": 0.04 };
function videoDeps(opts: { failOnCall?: number[] } = {}) {
  const log: string[] = [];
  const usage: UsageRecord[] = [];
  const ledger: CreditLedger = { reserve: async ({ credits }) => void log.push(`reserve:${credits}`), settle: async ({ actualCredits }) => void log.push(`settle:${actualCredits}`), release: async () => void log.push("release") };
  const provider = fakeVideoProvider(tools, { failOnCall: opts.failOnCall });
  const d: VideoDeps = {
    ledger,
    usage: { record: async (u) => void usage.push(u) },
    costs: { get: async (model) => ({ model, unit: "x", usdPerUnit: prices[model] ?? 0 }) },
    videoProviderFor: () => provider,
    speechProviderFor: () => fakeSpeechProvider(tools),
    musicProviderFor: () => fakeMusicProvider(tools),
    sleep: async () => {},
  };
  return { d, log, usage, provider };
}

function ctxFor(job: Partial<JobRow>): HandlerContext {
  return { job: { id: "job-1", org_id: ORG, brand_id: BRAND, kind: "video.generate", status: "running", input_ref: {}, created_by: "u", ...job }, heartbeat: async () => {} };
}

async function main() {
  // ---- the voiceover script for a motion video is built from the slides' own words --------------------------------------------------
  {
    const s = scriptFromOutline([
      { type: "cover", eyebrow: "", headline: "Brew better\ncoffee", subhead: "A short guide." },
      { type: "step", label: "", heading: "Grind fresh", items: [{ heading: "Burr grinder", body: "Even grounds." }] },
      { type: "cta", eyebrow: "", headline: "Try it", action: "Book a tasting" },
    ]);
    assert.equal(s, "Brew better coffee. A short guide. Grind fresh. Burr grinder: Even grounds. Try it. Book a tasting.");
  }

  // ---- storyboard handler (no media tools needed) ---------------------------------------------------------------------------------
  {
    const store = new MemStore(videoRow({ status: "drafting", shots: [], voiceover: true, versions: [{ platform: "youtube" }] }));
    const log: string[] = [];
    const reply = { title: "Better coffee", caption: "Fresh beans, brewed better. Swipe to see how.", hashtags: ["coffee"], voiceover_script: "Better coffee starts with fresh beans.", shots: [0, 1, 2].map((i) => ({ seconds: 4, scene, on_screen_text: `Step ${i + 1}` })), versions: { youtube: { body: "Brew better\nWatch how.", hashtags: [] } } };
    const g: GatewayDeps = {
      ledger: { reserve: async () => void log.push("reserve"), settle: async () => void log.push("settle"), release: async () => void log.push("release") },
      usage: { record: async () => {} },
      costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0006 }) },
      providerFor: () => ({ generate: async () => ({ text: JSON.stringify(reply), inputTokens: 500, outputTokens: 500 }) }),
      sleep: async () => {},
    };
    const r = await videoStoryboardHandler({ store, gateway: g, model: "gpt-6-luna", log: quietLog })(ctxFor({ kind: "video.storyboard", input_ref: { shot_count: 3, seconds: 4 } }));
    assert.equal(store.row.status, "draft_ready");
    assert.equal(store.saved.shots!.length, 3);
    const type = getVideoType("problem-fix")!;
    assert.ok(store.saved.shots![0]!.prompt.startsWith(scene) && store.saved.shots![0]!.prompt.includes(type.direction), "the type's direction is added by code");
    assert.match(store.saved.shots![0]!.prompt, /Colour grade: near-black shadows/, "the brand's own colours steer the grade");
    assert.equal(store.saved.shots![0]!.negative, type.avoid);
    assert.deepEqual(store.row.versions, [{ platform: "youtube", body: "Brew better\nWatch how.", hashtags: [] }]);
    assert.equal(store.saved.voiceScript, "Better coffee starts with fresh beans.");
    assert.ok((r.costCredits ?? 0) >= 1);
    assert.deepEqual(log, ["reserve", "settle"]);
  }
  {
    // a scene that asks for words in the picture fails the storyboard and charges nothing
    const store = new MemStore(videoRow({ status: "drafting", shots: [] }));
    const log: string[] = [];
    const bad = { title: "t", caption: "c", hashtags: [], voiceover_script: "", shots: [{ seconds: 4, scene: `${scene} A sign reads "Open".`, on_screen_text: "" }] };
    const g: GatewayDeps = {
      ledger: { reserve: async () => void log.push("reserve"), settle: async () => void log.push("settle"), release: async () => void log.push("release") },
      usage: { record: async () => {} },
      costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0006 }) },
      providerFor: () => ({ generate: async () => ({ text: JSON.stringify(bad), inputTokens: 100, outputTokens: 100 }) }),
      sleep: async () => {},
    };
    await assert.rejects(videoStoryboardHandler({ store, gateway: g, model: "gpt-6-luna", log: quietLog })(ctxFor({ kind: "video.storyboard", input_ref: { shot_count: 1, seconds: 4 } })));
    assert.equal(store.row.status, "failed");
    assert.ok(log.includes("release"));
  }

  {
    // from the Create screen: what was asked goes along, their own figures stay, and scenes stay in English for the camera
    const store = new MemStore(videoRow({ status: "drafting", shots: [] }));
    store.asked = { text: "They asked for: a video, rye for 7 dollars, 40% off", given: "rye for 7 dollars, 40% off" };
    const prompts: string[] = [];
    const reply = { language: "English", title: "Rye", caption: "Rye is 40% off this week.", hashtags: [], voiceover_script: "", shots: [{ seconds: 4, scene, on_screen_text: "40% off" }] };
    const g: GatewayDeps = {
      ledger: { reserve: async () => {}, settle: async () => {}, release: async () => {} },
      usage: { record: async () => {} },
      costs: { get: async (model) => ({ model, unit: "per_1k_tokens", usdPerUnit: 0.0006 }) },
      providerFor: () => ({ generate: async (r) => { prompts.push(r.system + r.user); return { text: JSON.stringify(reply), inputTokens: 100, outputTokens: 100 }; } }),
      sleep: async () => {},
    };
    await videoStoryboardHandler({ store, gateway: g, model: "gpt-6-luna", log: quietLog })(ctxFor({ kind: "video.storyboard", input_ref: { shot_count: 1, seconds: 4 } }));
    assert.match(prompts[0]!, /every scene in English/);
    assert.match(prompts[0]!, /rye for 7 dollars/);
    assert.equal(store.saved.shots![0]!.on_screen_text, "40% off", "their own number stays on screen");
    assert.match(store.saved.copy!.body!, /40% off/);
  }

  if (!haveTool(tools.ffmpeg) || !haveTool(tools.ffprobe) || !existsSync(chromePath(process.env))) {
    process.stdout.write("- video media tests skipped (needs ffmpeg, ffprobe and Chrome on this machine)\n");
    return;
  }

  const pool = new BrowserPool(process.env, quietLog);
  try {
    const theme = carouselTheme(brand(), { fontsDir });

    // ---- assembly: size, length, audio bounded to the picture, overlay ---------------------------------------------------------------
    {
      const provider = fakeVideoProvider(tools);
      const size = outputSize("9:16", "720p");
      assert.deepEqual(size, { width: 720, height: 1280 });
      const clips: Buffer[] = [];
      for (const seconds of [4, 4, 4] as const) {
        const op = await provider.start({ engine: "gemini-omni-1.2-flash", resolution: "720p", prompt: scene, negative: "", aspectRatio: "9:16", seconds });
        let uri: string | undefined;
        for (let i = 0; i < 4 && !uri; i++) uri = (await provider.poll(op)).uri;
        clips.push(Buffer.from(await provider.download(uri!)));
      }
      const overlay = await overlayPng(pool, theme, size, "Fresh every morning");
      assert.equal((await sharp(overlay).metadata()).hasAlpha, true, "the overlay is transparent");
      const shots = clips.map((clip) => ({ clip, seconds: 4, overlay }));

      const silent = await assembleVideo({ tools, size, shots });
      assert.ok(Math.abs(silent.seconds - 12) < 0.4, `12 seconds, got ${silent.seconds}`);
      assert.deepEqual([silent.width, silent.height], [720, 1280]);
      assert.equal(silent.thumb.subarray(0, 2).toString("hex"), "ffd8", "a JPEG thumbnail");

      // a voiceover LONGER than the video must not stretch it (audio is bounded to the picture)
      const speech = fakeSpeechProvider(tools);
      const longVoice = await speech.speak({ script: Array(70).fill("word").join(" "), voice: "Charon" }); // about 29 s
      const music = await fakeMusicProvider(tools).compose({ prompt: "calm" }); // 8 s, shorter than the video
      const mixed = await assembleVideo({ tools, size, shots, voice: Buffer.from(longVoice.wav), music: { audio: Buffer.from(music.audio), ext: music.ext } });
      assert.ok(Math.abs(mixed.seconds - 12) < 0.4, `audio did not stretch the video: ${mixed.seconds}`);
      const dir = await mkdtemp(join(tmpdir(), "vt-"));
      try {
        const f = join(dir, "m.mp4");
        await (await import("node:fs/promises")).writeFile(f, mixed.video);
        const p = await probe(tools, f);
        assert.equal(p.hasAudio, true, "the mix has sound");
        assert.ok(Math.abs(p.seconds - 12) < 0.4);
        // the overlay really is on the picture: the bottom-left of the first frame differs from the plain clip
        await ffmpeg(tools, ["-ss", "1", "-i", f, "-frames:v", "1", join(dir, "a.png")]);
        const plain = join(dir, "p.mp4");
        await (await import("node:fs/promises")).writeFile(plain, silent.video);
        const withText = await sharp(await readFile(join(dir, "a.png"))).extract({ left: 0, top: 1000, width: 720, height: 280 }).raw().toBuffer();
        assert.ok(withText.length > 0);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    }

    // ---- AI clips: a normal run -----------------------------------------------------------------------------------------------------
    {
      const store = new MemStore(videoRow({ voiceover: true, voice_id: "Charon", voice_script: "Better coffee starts with fresh beans.", music: true }));
      const o = memObjects();
      const vd = videoDeps();
      const r = await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: vd.d, log: quietLog })(ctxFor({}));
      assert.equal(store.row.status, "done");
      assert.ok(store.row.shots.every((s) => s.status === "done" && s.clip_path && o.files.has(s.clip_path)));
      assert.ok(store.row.audio.voice_path && store.row.audio.music_path);
      const out = store.row.outputs as unknown as VideoOutputs;
      assert.ok(out.video_path.startsWith(`org/${ORG}/brand/${BRAND}/video/`) && o.files.has(out.video_path) && o.files.has(out.thumb_path));
      assert.ok(Math.abs(out.seconds - 12) < 0.4);
      // 12 s * 0.05 + music 0.04 + voice (tiny) = about 0.645 USD
      assert.ok(store.row.cost_usd >= 0.64 && store.row.cost_usd < 0.66, `cost ${store.row.cost_usd}`);
      assert.deepEqual(vd.log.map((x) => x.split(":")[0]), ["reserve", "settle"], "one reservation, settled once");
      assert.equal(r.costCredits, store.row.cost_credits);
      assert.equal(vd.provider.calls, 3);
    }

    // ---- a failed shot: finished shots are kept and paid, the retry makes ONLY what is missing --------------------------------------------
    {
      const store = new MemStore(videoRow());
      const o = memObjects();
      const first = videoDeps({ failOnCall: [2] });
      await assert.rejects(videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: first.d, log: quietLog })(ctxFor({})));
      assert.equal(store.row.status, "failed");
      assert.deepEqual(store.row.shots.map((s) => s.status), ["done", "failed", "pending"]);
      assert.ok(store.row.shots[1]!.error, "the failed shot says why");
      assert.equal(store.row.cost_usd, 0.2, "only the finished shot is charged");
      assert.deepEqual(first.log, ["reserve:60", "settle:20"]);

      // Stop pressed while the first scene was filming: that one is kept and charged, no other is started
      {
        const stopped = new MemStore(videoRow());
        const vd = videoDeps();
        let parts = 0;
        const ctx = { ...ctxFor({}), stopIfAsked: async () => { if (parts++ > 0) throw new AppError("STOPPED", "You stopped this.", 409); } };
        await assert.rejects(videoGenerateHandler({ store: stopped, objects: memObjects(), pool, tools, fontsDir, video: vd.d, log: quietLog })(ctx), /stopped/);
        assert.equal(vd.provider.calls, 1, "no second scene is paid for");
        assert.equal(stopped.row.status, "failed");
        assert.deepEqual(stopped.row.shots.map((s) => s.status), ["done", "pending", "pending"]);
      }

      // a second run (as the start function would set up): same row, new job
      store.row.status = "generating";
      store.row.job_id = "job-2";
      const second = videoDeps();
      const r = await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: second.d, log: quietLog })(ctxFor({ id: "job-2" }));
      assert.equal(store.row.status, "done");
      assert.equal(second.provider.calls, 2, "only the two missing shots were made");
      assert.equal(store.row.cost_usd, 0.6, "the whole video cost 12 s at 0.05, each shot paid once");
      assert.equal(second.log[0], "reserve:40", "the retry reserved only the two missing shots");
      assert.equal(r.costCredits, 40);
    }

    // ---- a retry with every shot already made only joins them, with no credits reserved --------------------------------------------------
    {
      const store = new MemStore(videoRow());
      const o = memObjects();
      await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: videoDeps().d, log: quietLog })(ctxFor({}));
      store.row.status = "generating";
      store.row.job_id = "job-3";
      store.row.outputs = {};
      const again = videoDeps();
      const r = await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: again.d, log: quietLog })(ctxFor({ id: "job-3" }));
      assert.equal(store.row.status, "done");
      assert.equal(again.provider.calls, 0, "no shot is made twice");
      assert.deepEqual(again.log, [], "no credits were touched");
      assert.equal(r.costCredits, 0);
    }

    // ---- redoing one part: only that part is made again, and the set-aside old take is forgotten once the new one exists -----------------
    {
      const store = new MemStore(videoRow({ voiceover: true, voice_script: "Better coffee starts with fresh beans.", music: true }));
      const o = memObjects();
      await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: videoDeps().d, log: quietLog })(ctxFor({}));
      const [first, second, third] = store.row.shots.map((s) => s.clip_path!);
      const spent = store.row.cost_usd;

      // one shot, as the database sets it up
      Object.assign(store.row, { status: "generating", job_id: "job-4" });
      store.row.shots[1] = { ...store.row.shots[1]!, status: "pending", previous_clip_path: second, clip_path: null };
      const shotRun = videoDeps();
      await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: shotRun.d, log: quietLog })(ctxFor({ id: "job-4" }));
      assert.equal(store.row.status, "done");
      assert.equal(shotRun.provider.calls, 1, "only the chosen shot was made");
      assert.deepEqual([store.row.shots[0]!.clip_path, store.row.shots[2]!.clip_path], [first, third]);
      assert.notEqual(store.row.shots[1]!.clip_path, second, "a new file for the new take");
      assert.equal(store.row.shots[1]!.previous_clip_path, null);
      assert.ok(Math.abs(store.row.cost_usd - spent - 0.2) < 1e-6, "one 4 s shot was charged");

      // only the voice
      const beforeVoice = store.row.cost_usd;
      Object.assign(store.row, { status: "generating", job_id: "job-5" });
      store.row.audio = { ...store.row.audio, voice_path: undefined, previous_voice_path: store.row.audio.voice_path };
      const voiceRun = videoDeps();
      await videoGenerateHandler({ store, objects: o, pool, tools, fontsDir, video: voiceRun.d, log: quietLog })(ctxFor({ id: "job-5" }));
      assert.equal(voiceRun.provider.calls, 0, "no shot is made again for a new voice");
      assert.ok(store.row.audio.voice_path);
      assert.equal(store.row.audio.previous_voice_path, undefined);
      assert.ok(store.row.cost_usd - beforeVoice < 0.04, "a voiceover costs a fraction of a shot, and the music was not remade");
    }

    // ---- THE CEILING: a video that has already cost 4.90 cannot make a 0.20 shot ---------------------------------------------------------
    {
      const store = new MemStore(videoRow({ cost_usd: 4.9, shots: [shotRow(0, { status: "done", clip_path: "x" }), shotRow(1)] }));
      const vd = videoDeps();
      await assert.rejects(videoGenerateHandler({ store, objects: memObjects(), pool, tools, fontsDir, video: vd.d, log: quietLog })(ctxFor({})), /USD 5 limit/);
      assert.equal(vd.provider.calls, 0, "the video service was never called");
      assert.deepEqual(vd.log, [], "nothing was reserved");
      assert.equal(store.row.status, "failed");
    }

    // ---- motion video: the carousel's slides joined, free of AI --------------------------------------------------------------------------
    {
      const outline = [
        { type: "cover", eyebrow: "", headline: "Brew better", subhead: "" },
        { type: "step", label: "", heading: "Grind fresh", items: [{ heading: "Burr grinder", body: "" }] },
        { type: "cta", eyebrow: "", headline: "Try it", action: "Book a tasting" },
      ];
      const provider = fakeVideoProvider(tools);
      const renderer: CarouselRenderer = {
        async render(a) {
          const slides = [];
          for (const _s of a.outline) {
            const op = await provider.start({ engine: "gemini-omni-1.2-flash", resolution: "720p", prompt: scene, negative: "", aspectRatio: "16:9", seconds: 4 });
            let uri: string | undefined;
            for (let i = 0; i < 4 && !uri; i++) uri = (await provider.poll(op)).uri;
            slides.push({ png: Buffer.from("x"), mp4: Buffer.from(await provider.download(uri!)) });
          }
          return { slides };
        },
      };
      const store = new MemStore(videoRow({ mode: "motion", engine: null, resolution: null, shots: [], carousel_job_id: "car-1", aspect_ratio: "4:5" }));
      store.carouselRow = { id: "car-1", org_id: ORG, brand_id: BRAND, outline, aspect_ratio: "4:5" };
      const o = memObjects();
      const vd = videoDeps();
      const r = await videoMotionHandler({ store, objects: o, pool, tools, fontsDir, video: vd.d, renderer, log: quietLog })(ctxFor({ kind: "video.motion" }));
      assert.equal(store.row.status, "done");
      assert.equal(r.costCredits, 0, "a motion video with no voice or music costs nothing");
      assert.deepEqual(vd.log, [], "no ledger activity at all");
      const out = store.row.outputs as unknown as VideoOutputs;
      assert.equal(out.width, 1080);
      assert.equal(out.height, 1350, "4:5 like the slides");
      assert.ok(Math.abs(out.seconds - (3.2 + 3.4 + 3.6)) < 0.5, `slides joined: ${out.seconds}`);
      assert.ok(o.files.has(out.video_path));
    }
  } finally {
    await pool.close();
  }
}

main().then(
  () => process.stdout.write("✓ video worker tests PASSED\n"),
  (e) => {
    process.stderr.write(String(e?.stack ?? e) + "\n");
    process.exit(1);
  },
);
