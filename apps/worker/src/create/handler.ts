import sharp from "sharp";
import { AppError, BRAND_LOOK_ID, CREATE_LIMITS, aiChoice, createSkill, mostSlides, ownWords, pdfPages } from "@growth-os/shared";
import { CREATE_MAX_OUTPUT_TOKENS, buildCreateIdeasPrompt, findUnapprovedStatistics, generateJson, validateCreateIdeas, type GatewayDeps, type TextArgs } from "@growth-os/ai";
import type { CreateDraft } from "@growth-os/db";
import type { ObjectStore } from "../r2";
import { tryRemember } from "../memory";
import { removeUnapprovedStatistics, stripTokens } from "../research/clean";
import type { Handler, Logger } from "../runner";
import type { CreateStore } from "./store";

interface Deps {
  store: CreateStore;
  objects: ObjectStore;
  gateway: GatewayDeps;
  model: string;
  log: Logger;
}

/** Large enough to recognise a product and read a label; anything bigger only costs more. */
const LOOK_AT_PX = 1024;

/** The attached file as the model gets it. */
async function attached(d: CreateDraft, objects: ObjectStore): Promise<NonNullable<TextArgs["files"]>> {
  if (!d.file_path || !d.file_kind) return [];
  const bytes = await objects.get(d.file_path).catch((e: unknown) => {
    throw e instanceof AppError ? e : new AppError("NOT_FOUND", "The attached file could not be opened. Attach it again. Nothing was charged.", 404);
  });
  const name = d.file_name ?? "file";
  if (d.file_kind === "picture") {
    const small = await sharp(bytes).rotate().resize({ width: LOOK_AT_PX, height: LOOK_AT_PX, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer().catch(() => {
      throw new AppError("VALIDATION_ERROR", "The attached picture could not be read. Try a JPG or PNG. Nothing was charged.", 400);
    });
    return [{ name, contentType: "image/jpeg", base64: small.toString("base64") }];
  }
  const pages = pdfPages(bytes);
  if (bytes.length > CREATE_LIMITS.pdfBytes || (pages ?? 0) > CREATE_LIMITS.pdfPages) {
    throw new AppError("VALIDATION_ERROR", `The PDF is too long: up to ${CREATE_LIMITS.pdfPages} pages and ${CREATE_LIMITS.pdfBytes / 1024 / 1024} MB. Attach only the pages that matter. Nothing was charged.`, 400);
  }
  return [{ name, contentType: "application/pdf", base64: bytes.toString("base64"), pages }];
}

/**
 * create.ideas (about 1 credit): three ideas for what someone asked, before anything expensive is made. Numbers that are
 * neither approved facts nor in the person's own words are taken out. One question at most, and the ideas come all the same.
 */
export function createIdeasHandler(d: Deps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const draft = await d.store.getByJob(job.id, job.org_id);
    if (!draft || draft.brand_id !== job.brand_id) throw new AppError("NOT_FOUND", "That request could not be found.", 404);
    if (draft.status !== "thinking") return { output: { draftId: draft.id, skipped: true } };
    try {
      await heartbeat({ percent: 20, label: draft.file_path ? "Looking at your file" : "Reading what you wrote" });
      // The pages of a PDF are paid for once: new ideas go by what was read the first time.
      const known = draft.file_kind === "pdf" ? draft.material : null;
      const [ctx, files, sourceText, trend, recent, pastLooks, memory] = await Promise.all([
        d.store.loadBrandContext(job.org_id, job.brand_id),
        known ? [] : attached(draft, d.objects),
        d.store.sourceText(draft),
        d.store.trendTopic(draft),
        d.store.recent(job.org_id, job.brand_id),
        d.store.pastLooks(job.org_id, job.brand_id),
        d.store.memory(job.org_id, job.brand_id),
      ]);
      const input = {
        ask: draft.ask,
        notes: draft.notes,
        earlier: draft.ideas,
        platforms: draft.platforms,
        formats: draft.formats,
        mostSlides: mostSlides(draft.platforms),
        brandLook: draft.style_id === BRAND_LOOK_ID,
        pastLooks,
        recent,
        memory,
        known,
        file: draft.file_kind && !known ? { kind: draft.file_kind, use: draft.file_use } : null,
        sourceText,
        skill: createSkill(draft.skill)?.instruction ?? null,
      };
      const prompt = buildCreateIdeasPrompt(ctx, input);
      await heartbeat({ percent: 45, label: "Thinking of three ideas" });
      const res = await generateJson(d.gateway, {
        orgId: job.org_id,
        userId: job.created_by,
        jobId: job.id,
        model: aiChoice(draft.ai).model ?? d.model,
        system: prompt.system,
        user: prompt.user,
        files,
        maxOutputTokens: CREATE_MAX_OUTPUT_TOKENS,
        validate: (v) => validateCreateIdeas(v, input),
      });
      const { question } = res.data;
      const material = known ?? res.data.material;
      const own = { ...ctx, given: ownWords({ ask: draft.ask, notes: draft.notes, material }, trend) };
      const short = (t: string) => stripTokens(t, findUnapprovedStatistics(t, own));
      const ideas = res.data.ideas.map((i) => ({ ...i, title: short(i.title), what: removeUnapprovedStatistics(i.what, own) || short(i.what), opening: short(i.opening) }));
      await d.store.save(draft.id, job.org_id, { ideas, question, material: material || null });
      await tryRemember(d.store.remember, { orgId: job.org_id, brandId: job.brand_id, lesson: res.data.lesson, source: "idea", userId: job.created_by }, d.log);
      d.log.info("ideas ready", { org_id: job.org_id, job_id: job.id, draft_id: draft.id, file: draft.file_kind ?? "none", asked: Boolean(question) });
      return { output: { draftId: draft.id }, costCredits: res.credits };
    } catch (e) {
      await d.store.fail(draft, e instanceof AppError ? e.message : "The ideas could not be written. Nothing was charged. Please try again.");
      throw e;
    }
  };
}
