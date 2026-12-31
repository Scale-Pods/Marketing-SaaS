"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AI_CHOICE_IDS, AppError, DEFAULT_AI_CHOICE, MAX_CUSTOM_KEYWORDS, STRATEGY_GOAL_IDS, TREND_SOURCES, cleanSearchTerms, estimateTrendScanCredits, reportExtras } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { pickedAi, sectionAi } from "@/lib/api/ai-options";
import { startContentJob } from "@/lib/api/content-jobs";

const uuid = z.string().uuid();
const SOURCES = TREND_SOURCES;
const SECTIONS = ["goal_plan", "campaign_planning", "weekly_content_strategy", "content_pillars", "platform_strategy", "lead_generation_strategy", "cta_strategy", "content_calendar"] as const;
const OPTS = { feature: "strategy", level: "edit" } as const;

/** The customer's calendar date (YYYY-MM-DD). It must be within a day of the server's, so a wrong clock cannot skew a plan. */
const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => Math.abs(Date.parse(`${d}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) <= 86_400_000 * 1, "Date is out of range");

/** Which AI writes it. */
const ai = z.enum(AI_CHOICE_IDS).default(DEFAULT_AI_CHOICE);

export const startIntelligenceAction = withOrgAction({ ...OPTS, input: z.object({ brandId: uuid, ai }).strict() }, async (ctx, i) => {
  // The estimate includes reading each profile link on the Business page, so a short balance is refused up front.
  const { data: profile } = await ctx.supabase.from("brand_profiles").select("social_urls").eq("org_id", ctx.orgId).eq("brand_id", i.brandId).maybeSingle();
  const price = await pickedAi(ctx.supabase, "report", i.ai, reportExtras((profile?.social_urls ?? {}) as Record<string, string>));
  const r = await startContentJob(ctx, "intelligence.generate", i.brandId, { ai: i.ai }, price.about, price.most);
  revalidatePath("/intelligence");
  return r;
});

export const startTrendScanAction = withOrgAction(
  {
    ...OPTS,
    input: z
      .object({
        brandId: uuid,
        sources: z.array(z.enum(SOURCES)).max(SOURCES.length).optional(),
        counts: z.record(z.enum(SOURCES), z.number().int().min(1).max(50)).optional(),
        /** Some of the topics in the brand's intelligence report. Omitted means all of them. */
        topics: z.array(z.string().min(1).max(80)).max(10).optional(),
        /** The customer's own words. Cleaned here; searched first. */
        keywords: z.array(z.string().max(80)).max(MAX_CUSTOM_KEYWORDS).optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    // The chain is Business, then the Intelligence report, then Trends: a scan searches for the topics in the brand's newest
    // finished report. The topics the browser sends only narrow that list, they can never add to it.
    const { data: report } = await ctx.supabase
      .from("intelligence_reports")
      .select("id, search_topics")
      .eq("org_id", ctx.orgId)
      .eq("brand_id", i.brandId)
      .eq("status", "completed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!report) throw new AppError("VALIDATION_ERROR", "Generate the Intelligence report for this brand first. Trend scans search for the topics in it.", 400);
    const available = (report.search_topics ?? []) as string[];
    if (available.length === 0) throw new AppError("VALIDATION_ERROR", "The latest Intelligence report has no search topics. Run the report again, then scan trends.", 400);
    const wanted = new Set((i.topics ?? []).map((t) => t.trim().toLowerCase()));
    const fromReport = i.topics ? available.filter((t) => wanted.has(t.toLowerCase())) : available;
    // Their own words come first: most sources search only the first term.
    const own = cleanSearchTerms(i.keywords ?? [], MAX_CUSTOM_KEYWORDS);
    const topics = cleanSearchTerms([...own, ...fromReport]);
    if (topics.length === 0) throw new AppError("VALIDATION_ERROR", "Keep at least one report topic on, or add your own keyword.", 400);

    // No sources chosen means all of them (the database does the same).
    const estimate = estimateTrendScanCredits(i.sources?.length ? i.sources : SOURCES, i.counts ?? {});
    const r = await startContentJob(ctx, "trends.scan", i.brandId, { sources: i.sources ?? [], counts: i.counts ?? {}, topics }, estimate);
    revalidatePath("/trends");
    return r;
  },
);

export const startStrategyAction = withOrgAction(
  {
    ...OPTS,
    input: z
      .object({
        brandId: uuid,
        scope: z.enum(["day", "week", "month"]),
        platform: z.string().max(40).optional(),
        contentType: z.string().max(40).optional(),
        goal: z.enum(STRATEGY_GOAL_IDS).optional(),
        goalTarget: z.number().int().min(1).max(999_999_999).optional(),
        signalIds: z.array(uuid).max(50).optional(),
        today: localDate.optional(),
        ai,
      })
      .strict(),
  },
  async (ctx, i) => {
    const price = await pickedAi(ctx.supabase, "strategy", i.ai, { scope: i.scope });
    const input = {
      ai: i.ai,
      scope: i.scope,
      platform: i.platform ?? "",
      content_type: i.contentType ?? "",
      goal: i.goal ?? "",
      ...(i.goal && i.goalTarget ? { goal_target: i.goalTarget } : {}),
      signal_ids: i.signalIds ?? [],
      today: i.today ?? new Date().toISOString().slice(0, 10),
    };
    const r = await startContentJob(ctx, "strategy.generate", i.brandId, input, price.about, price.most);
    revalidatePath("/strategy", "layout");
    return r;
  },
);

export const regenerateStrategySectionAction = withOrgAction(
  { ...OPTS, input: z.object({ strategyId: uuid, section: z.enum(SECTIONS), today: localDate.optional() }).strict() },
  async (ctx, i) => {
    // RLS: only a strategy of the caller's own workspace is visible here.
    const { data: s } = await ctx.supabase.from("strategies").select("id, brand_id, status, ai_model, scope").eq("id", i.strategyId).eq("org_id", ctx.orgId).maybeSingle();
    if (!s) throw new AppError("NOT_FOUND", "That strategy was not found.", 404);
    if (s.status !== "completed" && s.status !== "approved") throw new AppError("VALIDATION_ERROR", "That strategy is not ready yet.", 400);
    const price = await sectionAi(ctx.supabase, s.ai_model, i.section === "content_calendar" ? "calendar" : "section", s.scope);
    const input = { strategy_id: s.id, section: i.section, today: i.today ?? new Date().toISOString().slice(0, 10) };
    const r = await startContentJob(ctx, "strategy.regenerate_section", s.brand_id, input, price.about, price.most);
    revalidatePath("/strategy", "layout");
    return r;
  },
);

/** Approve a strategy. The database makes sure only one stays approved per brand (the previous one is demoted). */
export const approveStrategyAction = withOrgAction({ ...OPTS, input: z.object({ strategyId: uuid }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("approve_strategy", { p_strategy: i.strategyId });
  if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
  revalidatePath("/strategy", "layout");
  return { strategyId: i.strategyId };
});

export const acceptCompetitorCandidateAction = withOrgAction({ ...OPTS, input: z.object({ candidateId: uuid }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("accept_competitor_candidate", { p_candidate: i.candidateId });
  if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
  revalidatePath("/clients");
  return { competitorId: data };
});

export const rejectCompetitorCandidateAction = withOrgAction({ ...OPTS, input: z.object({ candidateId: uuid }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("reject_competitor_candidate", { p_candidate: i.candidateId });
  if (error) throw new AppError(error.code === "42501" ? "FORBIDDEN" : "VALIDATION_ERROR", error.message, error.code === "42501" ? 403 : 400);
  revalidatePath("/clients");
  return { candidateId: i.candidateId };
});
