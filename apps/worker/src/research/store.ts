import type { SupabaseClient } from "@supabase/supabase-js";
import { PLAN_FORMATS, buildBrandContext, planFormat, type BrandContext, type PastPost } from "@growth-os/shared";
import type { CalendarEntry, RankedSignal } from "@growth-os/ai";
import type { BrandFact, BrandKit, BrandPillar, BrandProfile, BrandVoice } from "@growth-os/db";

export interface StrategyRow {
  id: string;
  status: string;
  scope: "day" | "week" | "month";
  platform: string;
  content_type: string;
  goal: "" | "awareness" | "engagement" | "leads" | "sales";
  goal_target: number | null;
  /** The first day of the plan; null for plans made before it was kept. */
  starts_on: string | null;
  source_signal_ids: string[];
  source_signals_snapshot: { id: string; source: string; topic: string }[];
  sections: Record<string, unknown>;
  content_calendar: CalendarEntry[];
  ai_summary?: string | null;
  /** The model that wrote it; null before the choice existed. */
  ai_model?: string | null;
  error_detail?: string | null;
}

export interface RunResult {
  status: "completed" | "partial";
  sourcesCompleted: string[];
  sourceStatus: Record<string, { ok: boolean; items?: number; reason?: string }>;
  summary: string;
}

/** Everything the research handlers read and write. Every call is scoped by org id, which the handler takes from the job row. */
export interface ResearchStore {
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  listCompetitors(orgId: string, brandId: string): Promise<{ name: string; website: string | null }[]>;
  websiteUrl(orgId: string, brandId: string): Promise<string | null>;
  /** The profile addresses on the Business page, by platform. */
  socialUrls(orgId: string, brandId: string): Promise<Record<string, string>>;

  /** Keeps which model writes this report or strategy. */
  setAiModel(table: "intelligence_reports" | "strategies", id: string, orgId: string, model: string): Promise<void>;

  getReportForJob(jobId: string, orgId: string): Promise<{ id: string; status: string; sections: Record<string, string> } | null>;
  saveReportSection(reportId: string, orgId: string, key: string, text: string): Promise<void>;
  finishReport(reportId: string, orgId: string, fullReport: string, searchTopics: string[]): Promise<void>;
  /** The newest finished report of this brand that has search topics: what a trend scan is based on. */
  latestSearchBasis(orgId: string, brandId: string): Promise<{ reportId: string; topics: string[] } | null>;
  failReport(reportId: string, orgId: string, message: string): Promise<void>;

  getStrategyForJob(jobId: string, orgId: string): Promise<StrategyRow | null>;
  getStrategy(strategyId: string, orgId: string): Promise<StrategyRow | null>;
  signalsFor(ids: string[], orgId: string, brandId: string): Promise<{ source: string; topic: string; reason: string | null }[]>;
  latestIntelligenceSummary(orgId: string, brandId: string): Promise<string | null>;
  /** This brand's published posts since then with the results the networks report, newest first. */
  pastPosts(orgId: string, brandId: string, since: string): Promise<PastPost[]>;
  /** Titles of the brand's latest planned posts in other plans, newest plan first. */
  recentTitles(orgId: string, brandId: string, exceptStrategyId: string): Promise<string[]>;
  saveStrategySection(strategyId: string, orgId: string, key: string, value: unknown): Promise<void>;
  saveCalendar(strategyId: string, orgId: string, items: CalendarEntry[]): Promise<void>;
  finishStrategy(strategyId: string, orgId: string, summary: string): Promise<void>;
  failStrategy(strategyId: string, orgId: string, message: string): Promise<void>;

  getRunForJob(jobId: string, orgId: string): Promise<{ id: string; status: string; sources_requested: string[] } | null>;
  /** Marks the run as running and records what it searches for (and from which report), if anything. */
  setRunRunning(runId: string, orgId: string, basis?: { reportId: string | null; topics: string[] }): Promise<void>;
  finishRun(runId: string, orgId: string, result: RunResult, signals: RankedSignal[]): Promise<void>;
  failRun(runId: string, orgId: string, message: string): Promise<void>;
}

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseResearchStore(db: SupabaseClient): ResearchStore {
  const strategyCols = "id, status, scope, platform, content_type, goal, goal_target, starts_on, source_signal_ids, source_signals_snapshot, sections, content_calendar, ai_summary, error_detail, ai_model";
  return {
    async loadBrandContext(orgId, brandId) {
      const [brand, profile, kit, voice, facts, pillars, lessons] = await Promise.all([
        db.from("brands").select("*").eq("id", brandId).eq("org_id", orgId).maybeSingle(),
        db.from("brand_profiles").select("*").eq("brand_id", brandId).eq("org_id", orgId).maybeSingle(),
        db.from("brand_kits").select("*").eq("brand_id", brandId).eq("org_id", orgId).maybeSingle(),
        db.from("brand_voice").select("*").eq("brand_id", brandId).eq("org_id", orgId).maybeSingle(),
        db.from("brand_facts").select("*").eq("brand_id", brandId).eq("org_id", orgId),
        db.from("brand_pillars").select("*").eq("brand_id", brandId).eq("org_id", orgId),
        // what a person typed first, then what was noticed lately
        db.from("brand_lessons").select("lesson, source").eq("brand_id", brandId).eq("org_id", orgId).order("updated_at", { ascending: false }).limit(25),
      ]);
      must(brand.error, "load brand");
      if (!brand.data) throw new Error("brand not found");
      return buildBrandContext({
        brand: brand.data,
        profile: (profile.data as BrandProfile | null) ?? null,
        kit: (kit.data as BrandKit | null) ?? null,
        voice: (voice.data as BrandVoice | null) ?? null,
        facts: (facts.data as BrandFact[] | null) ?? [],
        pillars: (pillars.data as BrandPillar[] | null) ?? [],
        lessons: ((lessons.data ?? []) as { lesson: string; source: string }[]).sort((a, b) => Number(b.source === "added") - Number(a.source === "added")).map((l) => l.lesson),
      });
    },
    async listCompetitors(orgId, brandId) {
      const { data, error } = await db.from("competitors").select("name, website_url").eq("brand_id", brandId).eq("org_id", orgId).limit(15);
      must(error, "load competitors");
      return (data ?? []).map((c) => ({ name: c.name as string, website: (c.website_url as string | null) ?? null }));
    },
    async websiteUrl(orgId, brandId) {
      const { data, error } = await db.from("brand_profiles").select("website_url").eq("brand_id", brandId).eq("org_id", orgId).maybeSingle();
      must(error, "load website");
      return (data?.website_url as string | null) ?? null;
    },

    async socialUrls(orgId, brandId) {
      const { data, error } = await db.from("brand_profiles").select("social_urls").eq("brand_id", brandId).eq("org_id", orgId).maybeSingle();
      must(error, "load social links");
      return (data?.social_urls ?? {}) as Record<string, string>;
    },

    async getReportForJob(jobId, orgId) {
      const { data, error } = await db.from("intelligence_reports").select("id, status, sections").eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load report");
      return data ? { id: data.id as string, status: data.status as string, sections: (data.sections ?? {}) as Record<string, string> } : null;
    },
    async saveReportSection(reportId, orgId, key, text) {
      const { data, error } = await db.from("intelligence_reports").select("sections").eq("id", reportId).eq("org_id", orgId).single();
      must(error, "read sections");
      const sections = { ...((data?.sections ?? {}) as Record<string, string>), [key]: text };
      const up = await db.from("intelligence_reports").update({ sections }).eq("id", reportId).eq("org_id", orgId);
      must(up.error, "save section");
    },
    async finishReport(reportId, orgId, fullReport, searchTopics) {
      const { error } = await db.from("intelligence_reports").update({ status: "completed", full_report: fullReport, search_topics: searchTopics, error_message: null }).eq("id", reportId).eq("org_id", orgId);
      must(error, "finish report");
    },
    async latestSearchBasis(orgId, brandId) {
      const { data, error } = await db
        .from("intelligence_reports")
        .select("id, search_topics")
        .eq("org_id", orgId)
        .eq("brand_id", brandId)
        .eq("status", "completed")
        .not("search_topics", "eq", "{}")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      must(error, "load search topics");
      const topics = (data?.search_topics ?? []) as string[];
      return data && topics.length > 0 ? { reportId: data.id as string, topics } : null;
    },
    async failReport(reportId, orgId, message) {
      const { error } = await db.from("intelligence_reports").update({ status: "failed", error_message: message.slice(0, 1000) }).eq("id", reportId).eq("org_id", orgId);
      must(error, "fail report");
    },

    async setAiModel(table, id, orgId, model) {
      const { error } = await db.from(table).update({ ai_model: model }).eq("id", id).eq("org_id", orgId);
      must(error, "keep the AI model");
    },
    async getStrategyForJob(jobId, orgId) {
      const { data, error } = await db.from("strategies").select(strategyCols).eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load strategy");
      return (data as StrategyRow | null) ?? null;
    },
    async getStrategy(strategyId, orgId) {
      const { data, error } = await db.from("strategies").select(strategyCols).eq("id", strategyId).eq("org_id", orgId).maybeSingle();
      must(error, "load strategy");
      return (data as StrategyRow | null) ?? null;
    },
    async signalsFor(ids, orgId, brandId) {
      if (ids.length === 0) return [];
      const { data, error } = await db.from("trend_signals").select("source, topic, relevance_reason").in("id", ids).eq("org_id", orgId).eq("brand_id", brandId);
      must(error, "load signals");
      return (data ?? []).map((s) => ({ source: s.source as string, topic: s.topic as string, reason: (s.relevance_reason as string | null) ?? null }));
    },
    async latestIntelligenceSummary(orgId, brandId) {
      const { data, error } = await db
        .from("intelligence_reports")
        .select("full_report")
        .eq("org_id", orgId)
        .eq("brand_id", brandId)
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      must(error, "load latest report");
      return (data?.full_report as string | null) ?? null;
    },
    async pastPosts(orgId, brandId, since) {
      const { data, error } = await db
        .from("post_analytics")
        .select("scheduled_post_id, platform, published_at, engagement, engagement_rate")
        .eq("org_id", orgId)
        .eq("brand_id", brandId)
        .gte("published_at", since)
        .order("published_at", { ascending: false })
        .limit(200);
      must(error, "read results");
      const rows = data ?? [];
      if (rows.length === 0) return [];
      const sent = await db.from("scheduled_posts").select("id, caption, content_item_id").eq("org_id", orgId).in("id", rows.map((r) => r.scheduled_post_id as string));
      must(sent.error, "read published posts");
      const posts = new Map((sent.data ?? []).map((p) => [p.id as string, p as { caption: string | null; content_item_id: string | null }]));
      const itemIds = [...new Set([...posts.values()].flatMap((p) => p.content_item_id ?? []))];
      const items = itemIds.length ? await db.from("content_items").select("id, title, type").eq("org_id", orgId).in("id", itemIds) : { data: [], error: null };
      must(items.error, "read what they were made from");
      const made = new Map((items.data ?? []).map((i) => [i.id as string, i as { title: string | null; type: string | null }]));
      return rows.map((r) => {
        const post = posts.get(r.scheduled_post_id as string);
        const item = post?.content_item_id ? made.get(post.content_item_id) : undefined;
        const caption = (post?.caption ?? "").trim();
        return {
          id: r.scheduled_post_id as string,
          itemId: item ? post!.content_item_id : null,
          title: (item?.title?.trim() || caption.split("\n")[0] || "A post without words").slice(0, 200),
          platform: r.platform as string,
          format: PLAN_FORMATS[planFormat(item?.type, r.platform as string)],
          publishedAt: new Date(r.published_at as string).toISOString(),
          opening: caption.slice(0, 300),
          engagement: Number(r.engagement),
          engagementRate: r.engagement_rate === null ? null : Number(r.engagement_rate),
        };
      });
    },
    async recentTitles(orgId, brandId, exceptStrategyId) {
      const { data, error } = await db.from("plan_posts").select("title").eq("org_id", orgId).eq("brand_id", brandId).neq("strategy_id", exceptStrategyId).order("created_at", { ascending: false }).limit(40);
      must(error, "read earlier plans");
      return [...new Set((data ?? []).map((p) => p.title as string))];
    },
    async saveStrategySection(strategyId, orgId, key, value) {
      const { data, error } = await db.from("strategies").select("sections").eq("id", strategyId).eq("org_id", orgId).single();
      must(error, "read sections");
      const sections = { ...((data?.sections ?? {}) as Record<string, unknown>), [key]: value };
      const up = await db.from("strategies").update({ sections }).eq("id", strategyId).eq("org_id", orgId);
      must(up.error, "save strategy section");
    },
    async saveCalendar(strategyId, orgId, items) {
      const { error } = await db.from("strategies").update({ content_calendar: items }).eq("id", strategyId).eq("org_id", orgId);
      must(error, "save calendar");
    },
    async finishStrategy(strategyId, orgId, summary) {
      const { error } = await db.from("strategies").update({ status: "completed", ai_summary: summary.slice(0, 10000), error_detail: null }).eq("id", strategyId).eq("org_id", orgId).eq("status", "processing");
      must(error, "finish strategy");
    },
    async failStrategy(strategyId, orgId, message) {
      const { error } = await db.from("strategies").update({ status: "failed", error_detail: message.slice(0, 1000) }).eq("id", strategyId).eq("org_id", orgId).eq("status", "processing");
      must(error, "fail strategy");
    },

    async getRunForJob(jobId, orgId) {
      const { data, error } = await db.from("trend_runs").select("id, status, sources_requested").eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load run");
      return data ? { id: data.id as string, status: data.status as string, sources_requested: (data.sources_requested ?? []) as string[] } : null;
    },
    async setRunRunning(runId, orgId, basis) {
      const { error } = await db
        .from("trend_runs")
        .update({ status: "running", ...(basis ? { search_topics: basis.topics, intelligence_report_id: basis.reportId } : {}) })
        .eq("id", runId)
        .eq("org_id", orgId);
      must(error, "start run");
    },
    async finishRun(runId, orgId, result, signals) {
      const { data: run, error: rErr } = await db.from("trend_runs").select("brand_id").eq("id", runId).eq("org_id", orgId).single();
      must(rErr, "load run brand");
      if (signals.length > 0) {
        const { error } = await db.from("trend_signals").insert(
          signals.map((s) => ({
            org_id: orgId,
            brand_id: run!.brand_id as string,
            run_id: runId,
            source: s.source.slice(0, 60),
            topic: s.topic.slice(0, 500),
            relevance_score: s.relevance_score,
            relevance_reason: s.relevance_reason.slice(0, 1000),
            url: s.url ? s.url.slice(0, 1000) : null,
            meta: (s.meta ?? {}) as never,
          })),
        );
        must(error, "save signals");
      }
      const { error } = await db
        .from("trend_runs")
        .update({ status: result.status, sources_completed: result.sourcesCompleted, source_status: result.sourceStatus as never, ai_summary: result.summary.slice(0, 10000), finished_at: new Date().toISOString() })
        .eq("id", runId)
        .eq("org_id", orgId);
      must(error, "finish run");
    },
    async failRun(runId, orgId, message) {
      const { error } = await db.from("trend_runs").update({ status: "failed", error_message: message.slice(0, 1000), finished_at: new Date().toISOString() }).eq("id", runId).eq("org_id", orgId);
      must(error, "fail run");
    },
  };
}
