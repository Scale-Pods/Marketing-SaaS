import "server-only";
import { z } from "zod";
import {
  AI_CHOICE_IDS, AppError, GOAL_METRICS, PLAN_REPEAT_MAX_LIMIT, STRATEGY_GOALS, STRATEGY_GOAL_IDS, STUDIO_STYLES, addDays, PLATFORM_LIMITS, aiChoice, creditsText, getStudioStyle, nextStep, withoutChannel,
  planEnd, planMadeOn, planPostView, planRunCovered, planRunWords, plannedSlotsIn, repeatEvery, repeatPrice, suggestedFirstStart, suggestedLimit, firstStartProblem,
  type AskActionResult, type AskProposal, type AskSource, type JourneyActionKind, type MediaKindKey, type PlannedPost, type PlatformKey,
} from "@growth-os/shared";
import type { ChatTool } from "@growth-os/ai";
import type { CalendarItem } from "@growth-os/db";
import { saveBusinessDetailsAction } from "@/app/(app)/clients/details-action";
import { savePostsAction } from "@/app/(app)/publishing/actions";
import { startPlanBuildAction } from "@/app/(app)/strategy/build-actions";
import { savePlanRepeatAction } from "@/app/(app)/strategy/repeat-actions";
import { makePlanPostsAction } from "@/app/(app)/strategy/run-actions";
import { loadAiOptions } from "@/lib/api/ai-options";
import type { OrgContext } from "@/lib/api/with-org";
import { getAppContext } from "@/lib/app-context";
import { loadJourney } from "@/lib/journey";
import { planDay } from "@/lib/plan-day";
import { planBuildOffer } from "@/lib/plan-build";
import { loadPlanPlaces } from "@/lib/plan-places";
import { loadPlanRepeat } from "@/lib/plan-repeat";
import { loadPlanRun, planRunOffer } from "@/lib/plan-run";
import { loadPlanWork } from "@/lib/plan-work";
import { Refused } from "@/lib/server-only/ask-refused";

/**
 * The steps of the journey as actions anyone but a button may offer: Ask AI now, other AI apps later. Each has three parts:
 * what it needs to be told, a card that says exactly what will happen and what it costs, and the doing. The doing is always
 * the same server action the screen's own button uses, so access, prices and limits are checked there, once for all.
 */
export interface JourneyContext {
  supabase: OrgContext["supabase"];
  orgId: string;
  userId: string;
  brandId: string | null;
  /** Today where the person is. */
  today: string;
  timeZone: string;
  /** Credits set aside for the answer now being written. They come back, so a card counts them as there. */
  held?: number;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined);
const cut = (v: string, n: number) => (v.length > n ? `${v.slice(0, n)}…` : v);
const need = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T | null => {
  if (r.error) throw new Error(`could not read ${what}: ${r.error.message}`);
  return r.data;
};
const brandOf = (c: JourneyContext): string => {
  if (!c.brandId) throw new Refused("There is no brand yet. The person adds one on the Business screen first.");
  return c.brandId;
};
const goalOf = (v: unknown) => STRATEGY_GOAL_IDS.find((g) => g === v);
const goalWords = (goal: string | undefined, target: number | undefined) => {
  const g = STRATEGY_GOALS.find((x) => x.id === goal);
  return g ? `${g.label}${target ? `, ${target.toLocaleString("en-US")} ${GOAL_METRICS[g.metric].label}` : ""}` : "The AI suggests one";
};
const day = { type: "string" as const, description: "YYYY-MM-DD" };
const goalArgs = {
  goal: { type: "string" as const, enum: [...STRATEGY_GOAL_IDS], description: "Only when the person said what they want." },
  goal_target: { type: "integer" as const, description: "Their own number for it, only when they gave one." },
  ai: { type: "string" as const, enum: [...AI_CHOICE_IDS], description: "Which AI writes it. Default fast, the cheapest. Use another only when the person asks for it." },
};
/** What a server action answered, or its reason in its own words. */
const done = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; message: string } }): T => {
  if (!r.ok) throw new AppError(r.error.code as ConstructorParameters<typeof AppError>[0], r.error.message, 400);
  return r.data;
};

interface JourneyAction {
  kind: JourneyActionKind;
  tool: ChatTool;
  propose(c: JourneyContext, args: Record<string, unknown>): Promise<AskProposal>;
  run(c: JourneyContext, params: Record<string, unknown>): Promise<AskActionResult>;
}

// ---- 1. the business --------------------------------------------------------------------------------------------------
const FIELDS = {
  name: ["Name", 120, "The business name."],
  tagline: ["Tagline", 300, "One line."],
  industry: ["Industry", 120, "A few words."],
  description: ["What it does", 3000, "Two to five sentences."],
  products_services: ["Products and services", 3000, "What it sells, one per line."],
  target_audience: ["Customers", 3000, "Who buys it."],
  goals: ["Goals", 3000, "What the business wants from its marketing."],
  brand_voice_summary: ["How it sounds", 1000, "The tone of voice in a sentence or two."],
  website_url: ["Website", 500, "The full address, https://..."],
} as const;
type Field = keyof typeof FIELDS;
const fieldKeys = Object.keys(FIELDS) as Field[];

const saveBusiness: JourneyAction = {
  kind: "save_business",
  tool: {
    name: "suggest_business_details",
    description: "Suggest filling in or changing the business profile, which everything the AI writes starts from. Give only what the person, their file or their website said; leave out what you do not know, never guess. Fields you leave out stay as they are.",
    parameters: { type: "object", properties: Object.fromEntries(fieldKeys.map((k) => [k, { type: "string" as const, description: FIELDS[k][2] }])) },
  },
  async propose(c, args) {
    const brandId = brandOf(c);
    const [brand, profile] = await Promise.all([
      c.supabase.from("brands").select("name").eq("org_id", c.orgId).eq("id", brandId).maybeSingle(),
      c.supabase.from("brand_profiles").select("*").eq("org_id", c.orgId).eq("brand_id", brandId).maybeSingle(),
    ]);
    const was = { ...(need(profile, "the profile") ?? {}), name: need(brand, "the brand")?.name } as Record<string, unknown>;
    const details: Partial<Record<Field, string>> = {};
    const rows: [string, string][] = [];
    for (const k of fieldKeys) {
      let next = str(args[k], FIELDS[k][1]);
      if (k === "website_url" && next && !/^https?:\/\//i.test(next)) next = `https://${next}`;
      const before = str(was[k], 4000);
      if (!next || next === before) continue;
      details[k] = next;
      rows.push([before ? `${FIELDS[k][0]} (replaces “${cut(before, 40)}”)` : FIELDS[k][0], cut(next, 260)]);
    }
    if (!rows.length) throw new Refused("Nothing would change: the profile already says this, or no details were given.");
    return { kind: "save_business", params: { brandId, details }, show: { title: "Save these business details", rows } };
  },
  async run(_c, params) {
    const r = done(await saveBusinessDetailsAction(params));
    return { text: `Saved ${r.saved} ${r.saved === 1 ? "detail" : "details"} on the business profile.`, href: "/clients", say: "Now make my plan" };
  },
};

// ---- 2. report, trends and plan ------------------------------------------------------------------------------------------
const buildPlan: JourneyAction = {
  kind: "build_plan",
  tool: {
    name: "suggest_plan",
    description: "Suggest making a plan: one press makes the Intelligence report when there is none, scans for trends, then writes the strategy with its posts and dates. Use only for just a report or just a trend scan. The card shows the price.",
    parameters: {
      type: "object",
      properties: {
        length: { type: "string", enum: ["day", "week", "month"], description: "Default week." },
        starts_on: { ...day, description: "YYYY-MM-DD. Default today, also for \"a month of posts\". Only when they say next week or next month, give its first day." },
        only: { type: "string", enum: ["report", "trends"], description: "Only when they asked for just that." },
        ...goalArgs,
      },
    },
  },
  async propose(c, args) {
    const brandId = brandOf(c);
    const scope = (["day", "week", "month"] as const).find((s) => s === args.length) ?? "week";
    const only = (["report", "trends"] as const).find((s) => s === args.only);
    const ai = aiChoice(args.ai).id;
    const startsOn = str(args.starts_on, 10) || c.today;
    if (startsOn < c.today || startsOn > addDays(c.today, 60) || firstStartProblem(startsOn, addDays(startsOn, -1))) throw new Refused("The plan has to start today or within the next 60 days, as YYYY-MM-DD.");
    const open = need(await c.supabase.from("plan_builds").select("id").eq("org_id", c.orgId).eq("brand_id", brandId).in("state", ["report", "trends", "writing"]).limit(1), "what is being made");
    if (open?.length) throw new Refused("One is being made right now. Wait until it is ready.");
    const goal = goalOf(args.goal);
    const goalTarget = goal ? whole(args.goal_target) : undefined;
    const offer = await planBuildOffer({ brandId, scope, ai, only }).catch((e: unknown) => {
      if (e instanceof AppError) throw new Refused(e.message);
      throw e;
    });
    const balance = offer.balance + (c.held ?? 0);
    const parts = [offer.report && "an Intelligence report", offer.trends && "a trend scan", offer.plan && "the plan with its posts"].filter(Boolean) as string[];
    const rows: [string, string][] = [["Makes", `${parts.join(", then ")}.`]];
    if (offer.plan) rows.push(["For", scope === "day" ? planDay(startsOn) : `${planDay(startsOn)} to ${planDay(planEnd(startsOn, scope))}`], ["Goal", goalWords(goal, goalTarget)]);
    if (offer.report || offer.plan) rows.push(["Written by", offer.ai.name ?? offer.ai.label]);
    rows.push(["Price", `About ${creditsText(offer.about)}, never more than ${offer.most}. You have ${balance}.`]);
    if (balance < offer.most) rows.push(["Not enough", "Credits have to be added before this can start."]);
    if (offer.plan) rows.push(["After that", "You read the plan and approve it. No post is made before that."]);
    return {
      kind: "build_plan",
      params: { brandId, scope, startsOn, ...(goal ? { goal } : {}), ...(goalTarget ? { goalTarget } : {}), ai, ...(only ? { only } : {}), agreedMost: offer.most },
      show: { title: only === "report" ? "Make an Intelligence report" : only === "trends" ? "Scan for trends" : `Make a plan for a ${scope}`, rows },
    };
  },
  async run(_c, params) {
    const r = done(await startPlanBuildAction(params));
    const plan = !params.only;
    return { text: "Started. It takes a few minutes and you can leave. You are told when it is ready.", href: plan ? "/strategy" : params.only === "report" ? "/intelligence" : "/trends", ...(plan ? { say: "Approve the plan and make its posts" } : {}), build: r.buildId };
  },
};

// ---- 3. the posts ----------------------------------------------------------------------------------------------------------
const makePosts: JourneyAction = {
  kind: "make_posts",
  tool: {
    name: "suggest_making_posts",
    description: "Suggest approving the brand's newest plan, if nobody has yet, and making all its posts: pictures, carousels and short videos. The card shows what is made, when and the price. The posts then wait in Creative Review for approval.",
    parameters: { type: "object", properties: { look: { type: "string", description: `The look of the pictures, only if they asked: ${STUDIO_STYLES.map((s) => s.label).join(", ")}.` } } },
  },
  async propose(c, args) {
    const brandId = brandOf(c);
    const plans = need(await c.supabase.from("strategies").select("id, status, scope, starts_on, created_at, content_calendar").eq("org_id", c.orgId).eq("brand_id", brandId).in("status", ["completed", "approved"]).order("created_at", { ascending: false }).limit(20), "the plans") ?? [];
    const approved = plans.find((p) => p.status === "approved");
    const newest = plans.find((p) => p.status === "completed" && (!approved || p.created_at > approved.created_at));
    const plan = newest ?? approved;
    if (!plan) throw new Refused("There is no plan yet. Suggest making one first.");
    if (newest) {
      const may = await c.supabase.rpc("can_approve_strategy", { p_strategy: newest.id });
      if (may.error) throw new Error(may.error.message);
      if (may.data !== true) throw new Refused(`The newest plan (/strategy/${newest.id}) has to be approved by another owner or admin, or by someone with more access.`);
    }
    const posts = (plan.content_calendar ?? []) as CalendarItem[];
    // The same day the start counts with, so that the card and the start agree.
    const today = new Date().toISOString().slice(0, 10);
    const [work, run] = await Promise.all([loadPlanWork(posts.map((p) => p.id).join()), loadPlanRun(plan.id)]);
    const byId = new Map(posts.map((p) => [p.id, p as PlannedPost]));
    const offer = await planRunOffer({ brandId, posts, stateOf: (id) => planPostView(byId.get(id)!, work.get(id), today).state, run, today });
    if (!offer) throw new Refused("Making posts needs full access to AI Studio. An owner or admin can give it in Team & access.");
    const model = offer.models.find((m) => m.id === offer.defaultModel) ?? offer.models[0];
    if (!offer.picks.length || !model) throw new Refused(run?.status === "running" ? "The posts of this plan are being made already." : offer.skipped[0] ? `Nothing can be made: ${offer.skipped[0].reason}` : "Every post of this plan is made or begun already.");
    const said = str(args.look, 60).toLowerCase();
    const look = (said && STUDIO_STYLES.find((s) => s.label.toLowerCase().includes(said))?.id) || offer.look;
    const total = model.credits.reduce((a, b) => a + b, 0);
    const now = offer.picks.filter((p) => p.makeOn <= today).length;
    const balance = offer.balance + (c.held ?? 0);
    const covered = planRunCovered(model.credits, balance);
    const rows: [string, string][] = [
      ["Plan", `${plan.scope[0]!.toUpperCase()}${plan.scope.slice(1)} from ${planDay(plan.starts_on ?? plan.created_at.slice(0, 10))}`],
      ["Makes", planRunWords(offer.picks)],
      ["When", now === offer.picks.length ? "Now" : `${now ? `${now} now, the others` : "Each"} a week before ${now ? "they go" : "it goes"} out`],
    ];
    if (offer.picks.some((p) => p.kind === "picture")) rows.push(["Look of the pictures", getStudioStyle(look)?.label ?? look]);
    rows.push(["Price", `About ${creditsText(total)}. You have ${balance}.`]);
    if (covered < offer.picks.length) rows.push(["Not enough for all", covered ? `That covers about the first ${covered}. It then stops and tells you.` : "Credits have to be added first."]);
    if (newest) rows.push(["Approves the plan", "Pressing this approves it. Read it first."]);
    rows.push(["After that", "The posts wait in Creative Review. Nothing is published before someone approves it."]);
    return {
      kind: "make_posts",
      params: { strategyId: plan.id, styleId: look, model: model.id, approve: Boolean(newest), agreed: { posts: offer.picks.length, credits: total } },
      show: { title: newest ? "Approve the plan and make its posts" : `Make ${offer.picks.length === 1 ? "the last post" : `the ${offer.picks.length} posts`} of the plan`, rows, button: newest ? "Approve and make the posts" : "Make the posts" },
    };
  },
  async run(_c, params) {
    const r = done(await makePlanPostsAction(params));
    return { text: `${r.posts} ${r.posts === 1 ? "post is" : "posts are"} on the way. You are told when they are ready to check.`, href: `/strategy/${String(params.strategyId)}`, say: "Schedule my approved posts on their planned days" };
  },
};

// ---- 4. the schedule ----------------------------------------------------------------------------------------------------------
const MOST_SLOTS = 40;
/** Approved posts of a plan that are not on the schedule, where they may go and when. */
async function plannable(c: JourneyContext, brandId: string) {
  const access = await c.supabase.rpc("my_review_access", { p_org: c.orgId });
  if (access.error) throw new Error(access.error.message);
  const items = need(
    await c.supabase.from("content_items").select("id, title, platform, post_caption, plan_post_id").eq("org_id", c.orgId).eq("brand_id", brandId)
      .in("status", access.data?.[0]?.maker_checker ? ["approved"] : ["ready", "approved"]).not("plan_post_id", "is", null).order("updated_at", { ascending: false }).limit(60),
    "the finished posts",
  ) ?? [];
  const [places, media, channels] = await Promise.all([
    loadPlanPlaces(items.map((r) => r.plan_post_id)),
    items.length ? c.supabase.from("content_item_media").select("content_item_id, kind").eq("org_id", c.orgId).in("content_item_id", items.map((r) => r.id)) : { data: [], error: null },
    c.supabase.from("social_accounts").select("id, brand_id, platform, status, display_name").eq("org_id", c.orgId).eq("brand_id", brandId),
  ]);
  const files = need(media, "the files") ?? [];
  const accounts = need(channels, "the channels") ?? [];
  const kindOf = (k: string): MediaKindKey => (k === "pdf" ? "pdf" : k === "video" ? "video" : "image");
  const slots = plannedSlotsIn(
    c.timeZone,
    items.map((r) => ({ id: r.id, brandId, platform: r.platform, caption: r.post_caption ?? "", kinds: files.filter((f) => f.content_item_id === r.id).map((f) => kindOf(f.kind)), day: (r.plan_post_id && places.get(r.plan_post_id)?.day) || null })),
    accounts.map((a) => ({ id: a.id, brandId: a.brand_id, platform: a.platform, status: a.status })),
    new Date(),
  );
  return { slots: slots.slice(0, MOST_SLOTS), titles: new Map(items.map((r) => [r.id, r.title ?? "Untitled post"])), names: new Map(accounts.map((a) => [a.id, a.display_name ?? a.platform])), finished: items.length, channels: accounts.filter((a) => a.status === "active").length };
}

const slotsSchema = z.object({ brandId: z.string().uuid(), slots: z.array(z.object({ id: z.string().uuid(), channelIds: z.array(z.string().uuid()).min(1).max(10), when: z.string().datetime() }).strict()).min(1).max(MOST_SLOTS) }).strict();

const schedulePosts: JourneyAction = {
  kind: "schedule_posts",
  tool: {
    name: "suggest_schedule",
    description: "Suggest putting the plan's approved posts on the schedule, each on its planned day on the brand's connected channels. The card lists what goes where and when. They then go out by themselves at those times.",
    parameters: { type: "object", properties: {} },
  },
  async propose(c) {
    const brandId = brandOf(c);
    const p = await plannable(c, brandId);
    if (!p.slots.length) {
      throw new Refused(
        !p.finished ? "No post of a plan is approved and waiting for a date. Posts are approved in Creative Review (/review)."
          : !p.channels ? "No channel is connected, so posts have nowhere to go. An owner or admin connects one in Settings, Channels (/settings/channels)."
            : "The approved posts have no day ahead of them, or no connected channel for their platform. They can be scheduled by hand in Publishing (/publishing).",
      );
    }
    const at = new Intl.DateTimeFormat("en-GB", { timeZone: c.timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const listed = p.slots.slice(0, 12).map((s): [string, string] => [at.format(s.when), `${cut(p.titles.get(s.id) ?? "", 90)} → ${s.channelIds.map((id) => p.names.get(id)).join(", ")}`]);
    if (p.slots.length > listed.length) listed.push(["And", `${p.slots.length - listed.length} more on their planned days`]);
    listed.push(["Goes public", "Each goes out by itself at its time. You can change or cancel it in Publishing until then."]);
    return {
      kind: "schedule_posts",
      params: { brandId, slots: p.slots.map((s) => ({ id: s.id, channelIds: s.channelIds, when: s.when.toISOString() })) },
      show: { title: `Schedule ${p.slots.length} approved ${p.slots.length === 1 ? "post" : "posts"}`, rows: listed },
    };
  },
  async run(c, params) {
    const { brandId, slots } = slotsSchema.parse(params);
    // Only what is still waiting: one that was scheduled by hand since then must not go out twice.
    const open = await plannable(c, brandId);
    const failed: string[] = [];
    let n = 0;
    for (const s of slots) {
      const title = open.titles.get(s.id);
      if (!title) {
        failed.push("One is no longer waiting for a date.");
        continue;
      }
      const r = await savePostsAction({ brandId, accountIds: s.channelIds, contentItemId: s.id, mode: "schedule", scheduledFor: s.when });
      if (r.ok) n++;
      else failed.push(`${cut(title, 60)}: ${r.error.message}`);
    }
    if (n === 0) throw new AppError("VALIDATION_ERROR", `Nothing was scheduled. ${failed.slice(0, 3).join(" ")}`, 400);
    return { text: `${n} ${n === 1 ? "post is" : "posts are"} on the schedule.${failed.length ? ` Not scheduled: ${cut(failed.join(" "), 600)}` : ""}`, href: "/calendar" };
  },
};

// ---- 5. again and again ----------------------------------------------------------------------------------------------------------
const repeatPlans: JourneyAction = {
  kind: "repeat_plans",
  tool: {
    name: "suggest_repeating_plans",
    description: "Suggest letting the plan for each next week or month make itself, three days before it starts, within a monthly credit limit. People still approve every plan. Owners and admins only.",
    parameters: {
      type: "object",
      properties: {
        every: { type: "string", enum: ["week", "month"] },
        starts_on: { ...day, description: "The first day of the first one, YYYY-MM-DD. Default: right after the plan that runs now." },
        fresh_trends: { type: "boolean", description: "Scan for trends before each. Default true." },
        monthly_limit: { type: "integer", description: "Credits a month, only when they gave a number." },
        ...goalArgs,
      },
      required: ["every"],
    },
  },
  async propose(c, args) {
    const brandId = brandOf(c);
    const scope = args.every === "month" ? "month" : "week";
    const [state, options] = await Promise.all([loadPlanRepeat(brandId), loadAiOptions(c.supabase, "strategy", [{ scope }])]);
    if (!state.canChange) throw new Refused("Only an owner or admin can turn this on, because it spends credits by itself.");
    const ai = aiChoice(args.ai).id;
    const option = options[0]!.find((o) => o.id === ai);
    if (!option) throw new Refused("That AI is not switched on right now.");
    const today = new Date().toISOString().slice(0, 10);
    const firstStart = str(args.starts_on, 10) || suggestedFirstStart(scope, state.currentEnds, today);
    const problem = firstStartProblem(firstStart, today);
    if (problem) throw new Refused(problem);
    const freshTrends = args.fresh_trends !== false && Boolean(state.trends);
    const price = repeatPrice(option, freshTrends ? state.trends!.credits : 0);
    const monthlyLimit = Math.min(whole(args.monthly_limit) ?? suggestedLimit(scope, price), PLAN_REPEAT_MAX_LIMIT);
    if (monthlyLimit < price.most) throw new Refused(`One plan can take up to ${creditsText(price.most)}, so the monthly limit has to be at least ${price.most}.`);
    const goal = goalOf(args.goal);
    const goalTarget = goal ? whole(args.goal_target) : undefined;
    return {
      kind: "repeat_plans",
      params: { brandId, scope, firstStart, ...(goal ? { goal } : {}), ...(goalTarget ? { goalTarget } : {}), ai, freshTrends, monthlyLimit },
      show: {
        title: `A new plan ${repeatEvery(scope)}, by itself`,
        rows: [
          ["The first", `Starts on ${planDay(firstStart)}, made on ${planDay(planMadeOn(firstStart, today))}`],
          ["Goal", goalWords(goal, goalTarget)],
          ["Fresh trends", freshTrends ? "Yes, before each plan" : "No"],
          ["Price", `About ${creditsText(price.about)} a plan, never more than ${price.most}`],
          ["Monthly limit", `${creditsText(monthlyLimit)}. A plan that could pass it is not made, and you are told.`],
          ["You still", "Approve every plan. No post is made before that."],
          ...(state.repeat?.status === "on" ? ([["Replaces", "The settings that are on now"]] as [string, string][]) : []),
        ],
      },
    };
  },
  async run(_c, params) {
    done(await savePlanRepeatAction(params));
    return { text: "Turned on. You can change it or turn it off on the Strategy screen.", href: "/strategy" };
  },
};

export const JOURNEY_ACTIONS: readonly JourneyAction[] = [saveBusiness, buildPlan, makePosts, schedulePosts, repeatPlans];

/** What this person's access lets them do. The actions check it again; this only keeps useless offers away. */
export function journeyActionsFor(levels: ReadonlyMap<string, number>): JourneyAction[] {
  const at = (feature: string, level: number) => (levels.get(feature) ?? 0) >= level;
  const may: Record<JourneyActionKind, boolean> = {
    save_business: at("brand", 2),
    build_plan: at("strategy", 2),
    make_posts: at("strategy", 2) && at("studio", 3),
    schedule_posts: at("publishing", 2),
    repeat_plans: at("strategy", 2),
  };
  return JOURNEY_ACTIONS.filter((a) => may[a.kind]);
}

export async function runJourneyAction(c: JourneyContext, kind: string, params: Record<string, unknown>): Promise<AskActionResult> {
  const action = JOURNEY_ACTIONS.find((a) => a.kind === kind);
  if (!action) throw new AppError("NOT_FOUND", "That card was not found.", 404);
  return action.run(c, params);
}

/** Where the brand is on its journey and what comes next, for the assistant to look up. */
export async function journeyStatus(c: Pick<JourneyContext, "supabase" | "orgId" | "brandId" | "held">): Promise<{ data: unknown; sources: AskSource[] }> {
  if (!c.brandId) return { data: { note: "No brand is set up yet." }, sources: [] };
  const [facts, app] = await Promise.all([loadJourney(), getAppContext()]);
  if (!facts) throw new Error("could not read the journey");
  const [balance, builds, repeat] = await Promise.all([
    c.supabase.from("credit_balance").select("balance").eq("org_id", c.orgId).maybeSingle(),
    c.supabase.from("plan_builds").select("state, message, created_at").eq("org_id", c.orgId).eq("brand_id", c.brandId).order("created_at", { ascending: false }).limit(1),
    c.supabase.from("plan_repeats").select("status, scope, next_start").eq("org_id", c.orgId).eq("brand_id", c.brandId).maybeSingle(),
  ]);
  const next = nextStep(facts, app.role, app.features);
  const build = need(builds, "what was made")?.[0];
  const again = need(repeat, "the repeating plans");
  const run = facts.plan ? await loadPlanRun(facts.plan.id) : null;
  const coming = run?.posts.filter((p) => p.state === "waiting" || p.state === "making") ?? [];
  const nowhere = (platforms: (string | null)[]) => {
    const posts = withoutChannel(platforms, facts.channelPlatforms);
    return posts.length ? { posts, connect_them_at: "/settings/channels" } : null;
  };
  return {
    data: {
      business_profile_filled_in: facts.hasBusinessProfile,
      finished_reports: facts.reports,
      trends_found: facts.trends,
      being_made_now: facts.making,
      last_plan_made_in_one_go: build ? { state: build.state, problem: build.message } : null,
      plan_waiting_for_this_person_to_approve: facts.planToApprove ? `/strategy/${facts.planToApprove}` : null,
      plan_waiting_for_someone_else: facts.planWaiting ? `/strategy/${facts.planWaiting}` : null,
      approved_plan: facts.plan ? { link: `/strategy/${facts.plan.id}`, posts_planned: facts.plan.planned, posts_made: facts.plan.made, posts_to_make: facts.plan.left, posts_not_finished_before_their_day_passed: facts.plan.missed, posts_to_make_for_channels_not_connected: nowhere(facts.plan.leftFor), finished: facts.plan.over } : null,
      app_is_making_the_posts: run ? { state: run.status, still_to_make: coming.length, next_one_on: run.status === "running" ? (coming[0]?.make_on ?? null) : null, problem: run.stop_reason } : false,
      posts_waiting_for_their_decision: facts.toDecide ? { count: facts.toDecide, link: "/review" } : null,
      posts_ready_to_schedule: facts.ready,
      ready_posts_for_channels_not_connected: nowhere(facts.readyFor),
      connected_channels: [...new Set(facts.channelPlatforms.map((p) => PLATFORM_LIMITS[p as PlatformKey]?.label ?? p))],
      plans_make_themselves: again?.status === "on" ? { every: again.scope, next_starts: again.next_start } : false,
      credits: (need(balance, "the credits")?.balance ?? 0) + (c.held ?? 0),
      next_step: next ? { do: next.title, why: next.text, link: next.href } : "Nothing needs this person right now.",
    },
    sources: [{ label: "Where you are", href: "/dashboard" }],
  };
}
