import "server-only";
import { AppError, HELP_SCREENS, JOB_KIND_LABELS, SUPPORT_LIMITS, describeHelpStatus, helpScreensFor, screenForJobKind, type HelpStatusFacts, type Logger } from "@growth-os/shared";
import {
  cachedCostSource,
  openAiChatProvider,
  supabaseCostSource,
  type ChatProvider,
  type CostSource,
  type HelpPlan,
  type SupportBudget,
} from "@growth-os/ai";
import type { OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

const LEVELS = ["none", "view", "edit", "full"];
const DAY = 86_400_000;

export async function featureLevels(ctx: OrgContext): Promise<{ feature: string; level: string }[]> {
  const { data, error } = await ctx.supabase.rpc("my_feature_levels", { p_org: ctx.orgId });
  if (error) throw new AppError("INTERNAL_ERROR", "Could not check your access.", 500, error.message);
  return (data ?? []).map((f) => ({ feature: f.feature, level: LEVELS[f.level] ?? "none" }));
}

/** Screen ids turned into buttons, keeping only what this person can open. */
export function screenButtons(ids: readonly string[], role: string, features: { feature: string; level: string }[]) {
  const open = helpScreensFor(role, features);
  return ids.flatMap((id) => open.filter((s) => s.id === id));
}

export const screenLabelFor = (pathname: string | undefined): string | null =>
  [...HELP_SCREENS].sort((a, b) => b.href.length - a.href.length).find((s) => pathname === s.href || pathname?.startsWith(`${s.href}/`))?.label ?? null;

/** OpenAI, or a stand-in for local screen tests (never in production). */
export function chatProvider(): ChatProvider {
  if (process.env.AI_CHAT_PROVIDER === "fake" && process.env.NODE_ENV !== "production") {
    return {
      async *stream() {
        for (const piece of ["This is a **test answer**.\n\n1. Open Channels.\n", "2. Press “Reconnect”.\n", "SCREENS: channels, publishing"]) {
          await new Promise((r) => setTimeout(r, 300));
          yield piece;
        }
        return { inputTokens: 1000, outputTokens: 50 };
      },
    };
  }
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new AppError("PROVIDER_ERROR", "The assistant is not switched on yet. Use the User Manual, or Talk to our team.", 503);
  return openAiChatProvider(key);
}

const costs: CostSource = cachedCostSource(
  supabaseCostSource((model) =>
    createAdminClient().from("ai_cost_table").select("model, unit, usd_per_unit").eq("model", model).eq("active", true).maybeSingle(),
  ),
);
export const chatCosts = () => costs;

const REFUSALS: Record<string, [ConstructorParameters<typeof AppError>[0], string, number]> = {
  SUPPORT_DAILY_LIMIT: ["RATE_LIMITED", `You have reached today's limit of ${SUPPORT_LIMITS.questionsPerDay} questions. Try again tomorrow, or use Talk to our team.`, 429],
  SUPPORT_BUDGET: ["PROVIDER_ERROR", "The assistant has reached its limit for this month. Use the User Manual, or Talk to our team.", 503],
  NOT_MEMBER: ["FORBIDDEN", "Your access to this workspace is not active.", 403],
  NOT_FOUND: ["NOT_FOUND", "That conversation has ended. Start a new one.", 404],
  BAD_QUESTION: ["VALIDATION_ERROR", "Please type a shorter question.", 400],
};

export function supportError(message: string, fallback: string): AppError {
  const known = Object.entries(REFUSALS).find(([code]) => message.includes(code))?.[1];
  return known ? new AppError(...known) : new AppError("INTERNAL_ERROR", fallback, 500, { reason: message });
}

/** The limits and records, through the functions only the server may call. */
export function supportBudget(who: { orgId: string; userId: string }, question: string, conversationId: string | null): SupportBudget {
  return {
    async open({ estimateUsd }) {
      const { data, error } = await createAdminClient().rpc("support_ask", {
        p_org: who.orgId,
        p_user: who.userId,
        p_conversation: conversationId,
        p_body: question,
        p_estimate: estimateUsd,
        p_daily_limit: SUPPORT_LIMITS.questionsPerDay,
        p_month_cap: SUPPORT_LIMITS.monthlyCapUsd,
      });
      const row = data?.[0];
      if (error || !row) throw supportError(error?.message ?? "no row", "Could not send your question. Please try again.");
      return { conversationId: row.conversation_id, answerId: row.answer_id };
    },
    async close(answerId, r) {
      const { error } = await createAdminClient().rpc("support_finish", {
        p_answer: answerId,
        p_status: r.status,
        p_body: r.body,
        p_screens: r.screens,
        p_model: r.model,
        p_input_tokens: r.inputTokens,
        p_output_tokens: r.outputTokens,
        p_cost: r.costUsd,
      });
      if (error) throw new AppError("INTERNAL_ERROR", "The answer could not be saved.", 500, error.message);
    },
  };
}

export async function helpPlans(ctx: OrgContext): Promise<HelpPlan[]> {
  const { data, error } = await ctx.supabase.from("plans").select("name, tagline, features, currency, monthly_price_minor, yearly_price_minor, purchasable").order("sort_order");
  if (error) throw new AppError("INTERNAL_ERROR", "Could not read the plans.", 500, error.message);
  return (data ?? []).map((p) => ({
    name: p.name,
    tagline: p.tagline,
    features: p.features,
    currency: p.currency,
    monthlyMinor: p.monthly_price_minor,
    yearlyMinor: p.yearly_price_minor,
    purchasable: p.purchasable,
  }));
}

/**
 * The person's workspace in words, read with their own session, so the database's access rules apply. If it cannot be
 * read the assistant is told so, rather than being given half of it as if it were everything.
 */
export async function helpStatus(ctx: OrgContext, features: { feature: string; level: string }[], log: Logger): Promise<string> {
  const { supabase, orgId, user } = ctx;
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const countOnly = { count: "exact", head: true } as const;

  const [org, seen, waiting, scheduled, overdue, failedPosts, channels, websites, rules, failedMessages, balance, failedJobs, email] = await Promise.all([
    supabase.from("organizations").select("plan_id, trial_ends_at, ai_paused, publishing_paused").eq("id", orgId).single(),
    supabase.rpc("worker_last_seen"),
    supabase.from("jobs").select("id", countOnly).eq("org_id", orgId).eq("status", "queued").lt("created_at", ago(15 * 60_000)).gt("created_at", ago(DAY)),
    supabase.from("scheduled_posts").select("id", countOnly).eq("org_id", orgId).eq("status", "scheduled"),
    supabase.from("scheduled_posts").select("id", countOnly).eq("org_id", orgId).eq("status", "scheduled").lt("scheduled_for", ago(10 * 60_000)),
    supabase.from("scheduled_posts").select("last_error_message, updated_at", { count: "exact" }).eq("org_id", orgId).eq("status", "failed").gte("updated_at", ago(7 * DAY)).order("updated_at", { ascending: false }).limit(5),
    supabase.from("social_accounts").select("platform, status").eq("org_id", orgId).neq("status", "disconnected"),
    supabase.from("blog_sites").select("status").eq("org_id", orgId).neq("status", "disconnected"),
    supabase.from("comment_automations").select("paused_reason").eq("org_id", orgId).eq("enabled", true),
    supabase.from("leads").select("dm_error, updated_at", { count: "exact" }).eq("org_id", orgId).eq("dm_status", "failed").gte("updated_at", ago(7 * DAY)).order("updated_at", { ascending: false }).limit(3),
    supabase.from("credit_balance").select("balance").eq("org_id", orgId).maybeSingle(),
    supabase.from("jobs").select("kind, error_message, created_at", { count: "exact" }).eq("org_id", orgId).eq("status", "failed").neq("kind", "dummy").gte("created_at", ago(7 * DAY)).order("created_at", { ascending: false }).limit(5),
    supabase.from("notifications").select("email_state, email_detail").eq("org_id", orgId).eq("user_id", user.id).in("email_state", ["sent", "skipped", "failed"]).order("created_at", { ascending: false }).limit(1),
  ]);
  const unread = [org, seen, waiting, scheduled, overdue, failedPosts, channels, websites, rules, failedMessages, balance, failedJobs, email].find((r) => r.error);
  if (unread || !org.data) {
    log.warn("help assistant could not read the workspace status", { error: unread?.error?.message });
    return `The person's role: ${ctx.role}. The workspace status could not be read just now.`;
  }

  const o = org.data;
  const plan = await supabase.from("plans").select("name").eq("id", o.plan_id).maybeSingle();
  const sent = email.data?.[0];
  const facts: HelpStatusFacts = {
    role: ctx.role,
    planName: plan.data?.name ?? o.plan_id,
    trialEndsAt: o.plan_id === "trial" ? o.trial_ends_at : null,
    paymentsSetUp: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    health: {
      now,
      workerSeenAt: seen.data ?? null,
      waitingJobs: waiting.count ?? 0,
      publishingPaused: o.publishing_paused,
      aiPaused: o.ai_paused,
      posts: { scheduled: scheduled.count ?? 0, overdue: overdue.count ?? 0, failed: failedPosts.count ?? 0 },
      channels: { total: channels.data!.length, broken: channels.data!.filter((c) => c.status !== "active").length },
      websites: { total: websites.data!.length, broken: websites.data!.filter((w) => w.status !== "active").length },
      messages: { automations: rules.data!.length, paused: rules.data!.filter((r) => r.paused_reason).length, failed: failedMessages.count ?? 0 },
      ai: {
        credits: balance.data?.balance ?? 0,
        trialEnded: o.plan_id === "trial" && !!o.trial_ends_at && Date.parse(o.trial_ends_at) < now.getTime(),
        failed: failedJobs.count ?? 0,
      },
      email: sent ? { state: sent.email_state as "sent" | "skipped" | "failed", detail: sent.email_detail } : null,
    },
    channels: channels.data!,
    failures: [
      ...failedPosts.data!.map((p) => ({ at: p.updated_at, what: "Post did not go out", why: p.last_error_message, screen: "publishing" })),
      ...failedJobs.data!.map((j) => ({ at: j.created_at, what: `${JOB_KIND_LABELS[j.kind]?.label ?? j.kind} failed`, why: j.error_message, screen: screenForJobKind(j.kind) })),
      ...failedMessages.data!.map((l) => ({ at: l.updated_at, what: "Comment message not sent", why: l.dm_error, screen: "leads" })),
    ].sort((a, b) => b.at.localeCompare(a.at)),
  };
  return describeHelpStatus(facts, features);
}
