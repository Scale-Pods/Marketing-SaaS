import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, type BrandContext } from "@growth-os/shared";
import { buildRevisePrompt, generateJson, validateRevision, type GatewayDeps, type Revision } from "@growth-os/ai";
import type { Handler, Logger } from "../runner";
import { removeUnapprovedStatistics } from "../research/clean";
import { supabaseResearchStore } from "../research/store";
import { rememberIn, tryRemember, type Remember } from "../memory";

export interface ReviseItem {
  id: string;
  org_id: string;
  brand_id: string;
  status: string;
  platform: "instagram" | "linkedin" | "facebook" | "x" | "youtube" | null;
  title: string | null;
  body: string | null;
  hashtags: string[];
  cta: string | null;
}

/** What the revision handler needs from storage. The real one uses the service role and always filters by org. */
export interface ReviseStore {
  getItem(id: string, orgId: string): Promise<ReviseItem | null>;
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  applyRevision(item: ReviseItem, actor: string | null, rev: Revision, note: string): Promise<void>;
  /** Keeps what the note says about their taste, for later posts. */
  remember: Remember;
}

export function supabaseReviseStore(db: SupabaseClient): ReviseStore {
  const research = supabaseResearchStore(db);
  return {
    async getItem(id, orgId) {
      const { data, error } = await db
        .from("content_items")
        .select("id, org_id, brand_id, status, platform, title, body, hashtags, cta")
        .eq("id", id)
        .eq("org_id", orgId)
        .maybeSingle();
      if (error) throw new Error(`load content item: ${error.message}`);
      return (data as ReviseItem | null) ?? null;
    },
    loadBrandContext: (orgId, brandId) => research.loadBrandContext(orgId, brandId),
    remember: rememberIn(db),
    async applyRevision(item, actor, rev, note) {
      const { error } = await db.rpc("apply_content_revision", {
        p_item: item.id,
        p_actor: actor,
        p_title: rev.title || null,
        p_body: rev.body,
        p_hashtags: rev.hashtags,
        p_cta: rev.cta || null,
        p_note: note,
      });
      // The database refuses (for example the item was approved meanwhile) with a readable message.
      if (error) throw new AppError("VALIDATION_ERROR", error.code === "22023" ? error.message : "The revision could not be saved.", 400, error.message);
    },
  };
}

interface ReviseDeps {
  store: ReviseStore;
  gateway: GatewayDeps;
  model: string;
  log: Logger;
}

function inputFrom(input: unknown): { itemId: string; note: string } {
  const i = (input ?? {}) as { content_item_id?: unknown; note?: unknown };
  if (typeof i.content_item_id !== "string") throw new AppError("VALIDATION_ERROR", "This job has no post to revise.", 400);
  const note = typeof i.note === "string" ? i.note.trim() : "";
  if (!note) throw new AppError("VALIDATION_ERROR", "Say what should change before asking the AI to revise.", 400);
  return { itemId: i.content_item_id, note: note.slice(0, 1000) };
}

/**
 * content.revise: rewrites one post as the note asks (credits reserved, settled, usage recorded by the gateway).
 * The database applies the new text, counts the revision and sets the post back to Ready, and refuses if the post
 * was approved or put into review in the meantime. A failure is written on the job with a readable reason.
 */
export function contentReviseHandler(d: ReviseDeps): Handler {
  return async ({ job }) => {
    const { itemId, note } = inputFrom(job.input_ref);
    const item = await d.store.getItem(itemId, job.org_id);
    if (!item) throw new AppError("NOT_FOUND", "That post was not found.", 404);
    if (!["draft", "ready", "rejected"].includes(item.status)) {
      throw new AppError("VALIDATION_ERROR", "This post is in review or already approved. Send it back first, then revise it.", 400);
    }

    const ctx = await d.store.loadBrandContext(job.org_id, item.brand_id);
    const prompt = buildRevisePrompt(ctx, { platform: item.platform, title: item.title, body: item.body, hashtags: item.hashtags, cta: item.cta, note });
    const res = await generateJson(d.gateway, {
      orgId: job.org_id,
      userId: job.created_by,
      jobId: job.id,
      model: d.model,
      system: prompt.system,
      user: prompt.user,
      maxOutputTokens: 1500,
      validate: validateRevision,
    });

    // Approved facts only: an invented statistic is cut from the new copy, exactly as in the studio.
    const rev: Revision = {
      title: removeUnapprovedStatistics(res.data.title, ctx),
      body: removeUnapprovedStatistics(res.data.body, ctx),
      hashtags: res.data.hashtags,
      cta: removeUnapprovedStatistics(res.data.cta, ctx),
    };
    await d.store.applyRevision(item, job.created_by, rev, note);
    await tryRemember(d.store.remember, { orgId: job.org_id, brandId: item.brand_id, lesson: res.data.lesson ?? "", source: "review", userId: job.created_by }, d.log);
    d.log.info("content revised", { content_item_id: item.id, org_id: job.org_id, job_id: job.id });
    return { output: { contentItemId: item.id }, costCredits: res.credits };
  };
}
