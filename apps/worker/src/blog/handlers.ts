import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, blogBriefSchema, slugify, type BlogBrief, type BrandContext } from "@growth-os/shared";
import { BLOG_MAX_OUTPUT_TOKENS, buildBlogPrompt, generateJson, toBlogDraft, type BlogDraft, type GatewayDeps } from "@growth-os/ai";
import type { Handler, JobRow, Logger } from "../runner";
import { removeUnapprovedStatistics } from "../research/clean";
import { supabaseResearchStore } from "../research/store";
import { describeSource } from "../studio/store";

/** What the drafting job needs from storage. The real one uses the service role and always filters by org. */
export interface BlogStore {
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  /** The post this job already wrote, if it was delivered twice. */
  postOfJob(jobId: string, orgId: string): Promise<string | null>;
  /** Text describing the chosen trend or planned post. Null when it is gone. */
  sourceText(orgId: string, brandId: string, source: BlogBrief["source"]): Promise<string | null>;
  /** Saves the draft under a free web address and returns its id. */
  create(job: JobRow & { brand_id: string }, draft: BlogDraft): Promise<string>;
}

export function supabaseBlogStore(db: SupabaseClient): BlogStore {
  const research = supabaseResearchStore(db);
  return {
    loadBrandContext: (orgId, brandId) => research.loadBrandContext(orgId, brandId),
    async postOfJob(jobId, orgId) {
      const { data, error } = await db.from("blog_posts").select("id").eq("draft_job_id", jobId).eq("org_id", orgId).maybeSingle();
      if (error) throw new Error(`find blog post: ${error.message}`);
      return (data as { id: string } | null)?.id ?? null;
    },
    sourceText: (orgId, brandId, source) =>
      source.kind === "topic"
        ? Promise.resolve(null)
        : describeSource(db, orgId, brandId, source.kind === "trend" ? { signal_id: source.signalId } : { strategy_id: source.strategyId, calendar_index: source.index }),
    async create(job, d) {
      const { data: person } = job.created_by ? await db.from("profiles").select("full_name").eq("id", job.created_by).maybeSingle() : { data: null };
      const row = {
        org_id: job.org_id,
        brand_id: job.brand_id,
        draft_job_id: job.id,
        title: d.title,
        category: d.category,
        author_name: ((person as { full_name: string | null } | null)?.full_name ?? "").slice(0, 100),
        excerpt: d.excerpt,
        meta_title: d.metaTitle,
        meta_description: d.metaDescription,
        body: d.body,
        faqs: d.faqs,
        cta: d.cta,
        // the person who asked counts as the writer, so where two people are needed they cannot approve it
        created_by: job.created_by,
        edited_by: job.created_by,
      };
      const base = slugify(d.title) || "post";
      for (let n = 1; n <= 20; n++) {
        const { data, error } = await db
          .from("blog_posts")
          .insert({ ...row, slug: n === 1 ? base : `${base}-${n}` })
          .select("id")
          .single();
        if (data) return (data as { id: string }).id;
        // Only a taken address is worth another try.
        if (error?.code !== "23505" || !error.message.includes("slug")) throw new Error(`save blog draft: ${error?.message ?? "no row"}`);
      }
      throw new AppError("VALIDATION_ERROR", "Many posts already have this title. Change the topic a little and try again.", 400);
    },
  };
}

interface BlogDraftDeps {
  store: BlogStore;
  gateway: GatewayDeps;
  model: string;
  log: Logger;
}

/**
 * blog.draft: writes a first draft from the form's answers (credits reserved, settled and recorded by the gateway) and
 * saves it as an ordinary draft post. It goes through the same editing and approval as a post typed by hand.
 */
export function blogDraftHandler(d: BlogDraftDeps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const parsed = blogBriefSchema.safeParse(job.input_ref);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", "The form answers could not be read. Fill in the form again.", 400);
    const brief = parsed.data;

    const existing = await d.store.postOfJob(job.id, job.org_id);
    if (existing) return { output: { blogPostId: existing } };

    const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
    const source = await d.store.sourceText(job.org_id, job.brand_id, brief.source);
    if (brief.source.kind !== "topic" && !source) throw new AppError("NOT_FOUND", "The trend or planned post you chose is no longer there. Choose another one.", 404);

    await heartbeat({ percent: 15, label: "Writing the article" });
    const prompt = buildBlogPrompt(ctx, brief, source);
    const res = await generateJson(d.gateway, {
      orgId: job.org_id,
      userId: job.created_by,
      jobId: job.id,
      model: d.model,
      system: prompt.system,
      user: prompt.user,
      maxOutputTokens: BLOG_MAX_OUTPUT_TOKENS[brief.length],
      // Approved facts only: an invented statistic is cut, exactly as in the studio.
      validate: (v) => toBlogDraft(v, brief, (t) => removeUnapprovedStatistics(t, ctx)),
    });

    await heartbeat({ percent: 90, label: "Saving the draft" });
    const id = await d.store.create({ ...job, brand_id: job.brand_id }, res.data);
    d.log.info("blog draft written", { blog_post_id: id, org_id: job.org_id, job_id: job.id });
    return { output: { blogPostId: id }, costCredits: res.credits };
  };
}
