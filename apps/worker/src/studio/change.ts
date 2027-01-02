import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, QUEUE_NAMES, carouselOutlineSchema, fitWords, keepSaved, remember, type BrandContext, type EarlierWords, type PostWords } from "@growth-os/shared";
import { CHANGE_MAX_OUTPUT_TOKENS, buildChangeWordsPrompt, generateJson, validateChangedWords, type ChangedWords, type ChangeWordsInput, type GatewayDeps } from "@growth-os/ai";
import type { CarouselJob, StudioJob } from "@growth-os/db";
import { createRequest, type CreateRequest } from "../create/request";
import { rememberIn, tryRemember, type Remember } from "../memory";
import { removeUnapprovedStatistics } from "../research/clean";
import { supabaseResearchStore } from "../research/store";
import type { Handler, Logger } from "../runner";

type Table = "studio_jobs" | "carousel_jobs";

/** Storage for changing the words of a finished post. Service role, and every query is filtered by org. */
export interface ChangeStore {
  studio(id: string, orgId: string): Promise<StudioJob | null>;
  carousel(id: string, orgId: string): Promise<CarouselJob | null>;
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  request(column: "studio_job_id" | "carousel_job_id", orgId: string, id: string): Promise<CreateRequest | null>;
  /** Writes the change onto the row this job claimed, and only then. */
  save(table: Table, id: string, orgId: string, jobId: string, patch: Record<string, unknown>): Promise<void>;
  /** The post stays as it was, with a reason. */
  keepAsItWas(table: Table, id: string, orgId: string, jobId: string, status: string, message: string): Promise<void>;
  /** Draws the slides again (no AI, no credits). */
  drawSlides(c: CarouselJob): Promise<void>;
  /** Keeps what the change says about their taste, for later posts. */
  remember: Remember;
}

interface Deps {
  store: ChangeStore;
  gateway: GatewayDeps;
  model: string;
  log: Logger;
  now?: () => Date;
}

interface Change {
  note: string;
  /** The status the post had before. */
  was: string;
}

function read(input: unknown, key: "studio_job_id" | "carousel_job_id"): { id: string; change: Change } {
  const i = (input ?? {}) as Record<string, unknown>;
  const change = (i.change ?? {}) as Partial<Change>;
  const id = i[key];
  if (typeof id !== "string" || typeof change.note !== "string") throw new AppError("VALIDATION_ERROR", "This job has nothing to change.", 400);
  return { id, change: { note: change.note, was: typeof change.was === "string" ? change.was : "done" } };
}

const UNCHANGED = "The AI left your post as it was, so nothing was charged. Say it another way. A claim it cannot stand behind is left out: add it under approved facts on the Business page first.";

const plain = (w: PostWords | undefined) => [w?.hook ?? "", w?.body ?? "", w?.cta ?? "", (w?.hashtags ?? []).join(" ")].join("\u0000");

/** Checks the answer, and that it changed something: an answer that is the post as it was is asked for again, then refused free. */
function changedAnswer(value: unknown, input: ChangeWordsInput, ctx: BrandContext, unchanged: () => void): ChangedWords {
  const data = validateChangedWords(value, input, ctx);
  const same =
    plain(data.copy) === plain(input.copy) &&
    input.also.every((a) => !data.versions[a.platform] || plain(data.versions[a.platform]) === plain(a)) &&
    (!input.slides || JSON.stringify(data.slides) === JSON.stringify(input.slides));
  if (same) {
    unchanged();
    throw new Error("the post is exactly as it was: make the change that was asked for");
  }
  return data;
}

const message = (e: unknown) => (e instanceof AppError ? e.message : "The change could not be made. Your post is as it was, and nothing was charged. Please try again.");

/** Only approved facts, and numbers that are the person's own: in what they asked, or already in the post. */
function cleaned(ctx: BrandContext, change: string, request: CreateRequest | null, before: string): { ctx: BrandContext; clean: (w: PostWords) => PostWords } {
  const own = { ...ctx, given: [change, request?.given ?? "", before].join("\n") };
  return {
    ctx: own,
    clean: (w) => {
      const out = { ...w };
      for (const k of ["hook", "body", "cta"] as const) if (out[k]) out[k] = removeUnapprovedStatistics(out[k], own);
      return out;
    },
  };
}

/** studio.revise (about 1 credit): new words for a finished post and for each of its platforms. The old ones are kept. */
export function studioReviseHandler(d: Deps): Handler {
  return async ({ job }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const { id, change } = read(job.input_ref, "studio_job_id");
    const s = await d.store.studio(id, job.org_id);
    if (!s || s.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The studio job could not be found.", 404);
    if (s.status !== "drafting" || s.job_id !== job.id) return { output: { studioJobId: s.id, skipped: true } };

    let same = false;
    try {
      const [brand, request] = await Promise.all([d.store.loadBrandContext(job.org_id, job.brand_id), d.store.request("studio_job_id", job.org_id, s.id)]);
      const { ctx, clean } = cleaned(brand, change.note, request, JSON.stringify([s.copy, s.versions]));
      const input: ChangeWordsInput = { platform: s.platform, copy: s.copy, also: s.versions ?? [], note: change.note, request: request?.text };
      const prompt = buildChangeWordsPrompt(ctx, input);
      const res = await generateJson(d.gateway, {
        orgId: job.org_id,
        userId: job.created_by,
        jobId: job.id,
        model: d.model,
        system: prompt.system,
        user: prompt.user,
        maxOutputTokens: CHANGE_MAX_OUTPUT_TOKENS.post + input.also.length * CHANGE_MAX_OUTPUT_TOKENS.version,
        validate: (v) => changedAnswer(v, input, ctx, () => (same = true)),
      });
      const versions = (s.versions ?? []).map((v) => {
        const w = res.data.versions[v.platform];
        return w ? { ...v, ...fitWords(clean(w), v.platform) } : v;
      });
      await d.store.save("studio_jobs", s.id, job.org_id, job.id, {
        status: change.was,
        copy: fitWords(clean(res.data.copy), s.platform),
        versions: keepSaved(versions, s.versions ?? []),
        history: remember((s.history ?? []) as EarlierWords[], { copy: s.copy, versions: s.versions ?? [] }, change.note, (d.now?.() ?? new Date()).toISOString()),
        cost_credits: s.cost_credits + res.credits,
        unsaved: true,
        error_message: null,
      });
      await tryRemember(d.store.remember, { orgId: job.org_id, brandId: job.brand_id, lesson: res.data.lesson, source: "change", userId: job.created_by }, d.log);
      return { output: { studioJobId: s.id }, costCredits: res.credits };
    } catch (e) {
      await d.store.keepAsItWas("studio_jobs", s.id, job.org_id, job.id, change.was, same ? UNCHANGED : message(e));
      throw e;
    }
  };
}

/** carousel.revise (about 1 credit): new words on the slides and in the post, then the slides are drawn again. */
export function carouselReviseHandler(d: Deps): Handler {
  return async ({ job }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const { id, change } = read(job.input_ref, "carousel_job_id");
    const c = await d.store.carousel(id, job.org_id);
    if (!c || c.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "The carousel could not be found.", 404);
    if (c.status !== "drafting" || c.job_id !== job.id) return { output: { carouselJobId: c.id, skipped: true } };

    let same = false;
    try {
      const outline = carouselOutlineSchema.safeParse(c.outline);
      if (!outline.success) throw new AppError("VALIDATION_ERROR", "These slides cannot be read. Nothing was charged.", 400);
      const [brand, request] = await Promise.all([d.store.loadBrandContext(job.org_id, job.brand_id), d.store.request("carousel_job_id", job.org_id, c.id)]);
      const { ctx, clean } = cleaned(brand, change.note, request, JSON.stringify([c.copy, c.versions, c.outline]));
      const input: ChangeWordsInput = { platform: c.platform, copy: c.copy, also: c.versions ?? [], note: change.note, request: request?.text, slides: outline.data };
      const prompt = buildChangeWordsPrompt(ctx, input);
      const res = await generateJson(d.gateway, {
        orgId: job.org_id,
        userId: job.created_by,
        jobId: job.id,
        model: d.model,
        system: prompt.system,
        user: prompt.user,
        maxOutputTokens: CHANGE_MAX_OUTPUT_TOKENS.slides + input.also.length * CHANGE_MAX_OUTPUT_TOKENS.version,
        validate: (v) => changedAnswer(v, input, ctx, () => (same = true)),
      });
      const versions = (c.versions ?? []).map((v) => {
        const w = res.data.versions[v.platform];
        return w ? { ...v, ...fitWords(clean(w), v.platform) } : v;
      });
      await d.store.save("carousel_jobs", c.id, job.org_id, job.id, {
        status: change.was,
        copy: fitWords(clean(res.data.copy), c.platform),
        versions: keepSaved(versions, c.versions ?? []),
        outline: res.data.slides,
        history: remember((c.history ?? []) as EarlierWords[], { copy: c.copy, versions: c.versions ?? [], outline: c.outline as unknown[] }, change.note, (d.now?.() ?? new Date()).toISOString()),
        cost_credits: c.cost_credits + res.credits,
        unsaved: true,
        error_message: null,
      });
      await tryRemember(d.store.remember, { orgId: job.org_id, brandId: job.brand_id, lesson: res.data.lesson, source: "change", userId: job.created_by }, d.log);
      // The words are paid for and saved: a drawing that cannot start now is said, not treated as a failure.
      try {
        await d.store.drawSlides(c);
      } catch (e) {
        const why = e instanceof Error ? e.message : "The slides could not be drawn.";
        d.log.warn("changed slides not drawn", { job_id: job.id, carousel_job_id: c.id, error: why });
        await d.store.save("carousel_jobs", c.id, job.org_id, job.id, { error_message: `The words are changed, but the slides still show the old ones: ${why} Press “Render again”.` });
      }
      return { output: { carouselJobId: c.id }, costCredits: res.credits };
    } catch (e) {
      await d.store.keepAsItWas("carousel_jobs", c.id, job.org_id, job.id, change.was, same ? UNCHANGED : message(e));
      throw e;
    }
  };
}

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseChangeStore(db: SupabaseClient, send: (queue: string, jobId: string) => Promise<void>): ChangeStore {
  const research = supabaseResearchStore(db);
  const row = async <T>(table: Table, id: string, orgId: string) => {
    const { data, error } = await db.from(table).select("*").eq("id", id).eq("org_id", orgId).maybeSingle();
    must(error, "load the post to change");
    return (data as T | null) ?? null;
  };
  return {
    studio: (id, orgId) => row<StudioJob>("studio_jobs", id, orgId),
    carousel: (id, orgId) => row<CarouselJob>("carousel_jobs", id, orgId),
    remember: rememberIn(db),
    loadBrandContext: (o, b) => research.loadBrandContext(o, b),
    request: (column, orgId, id) => createRequest(db, orgId, column, id),
    async save(table, id, orgId, jobId, patch) {
      const { error } = await db.from(table).update(patch).eq("id", id).eq("org_id", orgId).eq("job_id", jobId);
      must(error, "save the change");
    },
    async keepAsItWas(table, id, orgId, jobId, status, why) {
      const { error } = await db.from(table).update({ status, error_message: why.slice(0, 1000) }).eq("id", id).eq("org_id", orgId).eq("job_id", jobId).eq("status", "drafting");
      must(error, "leave the post as it was");
    },
    async drawSlides(c) {
      const exports = c.exports?.length ? c.exports : ["png", "pdf"];
      const { data, error } = await db.rpc("start_carousel_job", { p_kind: "carousel.render", p_org: c.org_id, p_brand: c.brand_id, p_user: c.created_by, p_input: { carousel_job_id: c.id, exports } });
      const jobId = (data as { job_id: string }[] | null)?.[0]?.job_id;
      if (error || !jobId) throw new Error(error?.code === "P0001" ? error.message : "The drawing could not be started.");
      try {
        await send(QUEUE_NAMES.RENDER_CAROUSEL, jobId);
      } catch {
        const why = "The job queue was not reachable.";
        await db.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: why, finished_at: new Date().toISOString() }).eq("id", jobId);
        await db.from("carousel_jobs").update({ status: "done" }).eq("id", c.id).eq("job_id", jobId);
        throw new Error(why);
      }
    },
  };
}
