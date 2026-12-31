/**
 * What a strategy says, read for the screens: its goal, its pillars, how often each platform posts, and how the planned posts
 * are divided. The AI writes the facts; every count here comes from the planned posts themselves, so a picture can never
 * disagree with the plan. Plans made before goals and stages existed simply show less. Pure rules, no database.
 */
import { isVideoPost, normalizePlatform } from "./content-batch";
import { learnedNothing, planLearned } from "./learn";
import { PLATFORM_LIMITS } from "./publishing";

export const STRATEGY_GOALS = [
  { id: "awareness", label: "Be seen by more people", metric: "reach" },
  { id: "engagement", label: "Get more reactions", metric: "engagement" },
  { id: "leads", label: "Get more enquiries", metric: "enquiries" },
  { id: "sales", label: "Sell more", metric: "sales" },
] as const;
export type StrategyGoalId = (typeof STRATEGY_GOALS)[number]["id"];
export const STRATEGY_GOAL_IDS = STRATEGY_GOALS.map((g) => g.id) as [StrategyGoalId, ...StrategyGoalId[]];

/** What a goal is counted in. The first three are read from the networks; the others only the business itself knows. */
export const GOAL_METRICS = {
  reach: { label: "people reached", measured: true },
  engagement: { label: "likes, comments, shares and saves", measured: true },
  clicks: { label: "link clicks", measured: true },
  enquiries: { label: "enquiries", measured: false },
  sales: { label: "sales", measured: false },
} as const;
export type GoalMetric = keyof typeof GOAL_METRICS;
export const GOAL_METRIC_IDS = Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]];

/** Where the reader of a post is on the way to buying. */
export const BUYER_STAGES = [
  { id: "discover", label: "Discover", hint: "People who do not know you yet" },
  { id: "consider", label: "Consider", hint: "People comparing their options" },
  { id: "act", label: "Act", hint: "People ready to get in touch or buy" },
] as const;
export type BuyerStage = (typeof BUYER_STAGES)[number]["id"];
export const BUYER_STAGE_IDS = BUYER_STAGES.map((s) => s.id) as [BuyerStage, ...BuyerStage[]];

export const PILLAR_PURPOSES = { educate: "Teach", trust: "Build trust", engage: "Start conversations", convert: "Lead to a sale" } as const;
export type PillarPurpose = keyof typeof PILLAR_PURPOSES;
export const PILLAR_PURPOSE_IDS = Object.keys(PILLAR_PURPOSES) as [PillarPurpose, ...PillarPurpose[]];

/** The formats the studios here can make. A plan uses no others. */
export const PLAN_FORMATS = { post: "Picture post", carousel: "Carousel", video: "Short video" } as const;
export type PlanFormat = keyof typeof PLAN_FORMATS;
export const planFormat = (contentType: string | null | undefined, platform?: string | null): PlanFormat =>
  isVideoPost(contentType) || normalizePlatform(platform) === "youtube" ? "video" : /carousel/i.test(contentType ?? "") ? "carousel" : "post";

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const day = (v: unknown): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) && !Number.isNaN(Date.parse(`${str(v)}T00:00:00Z`)) ? str(v) : null);
const rows = (sections: unknown, section: string, key: string): Row[] => {
  const list = isRow(sections) && isRow(sections[section]) ? (sections[section] as Row)[key] : null;
  return Array.isArray(list) ? list.filter(isRow) : [];
};
const oneOf = <T extends string>(ids: readonly T[], v: unknown): T | null => ids.find((id) => id === v) ?? null;

export const platformName = (raw: string): string => {
  const p = normalizePlatform(raw);
  return p ? PLATFORM_LIMITS[p].label : raw.trim() || "Any platform";
};

export interface StrategyPost {
  scheduled_date: string | null;
  platform: string;
  content_type: string;
  title: string;
  hook?: string | null;
  pillar?: string | null;
  stage?: string | null;
}

export interface StrategySource {
  scope: "day" | "week" | "month";
  sections: unknown;
  calendar: readonly StrategyPost[];
  summary?: string | null;
}

export interface PlanGoal {
  goal: string;
  statement: string;
  why: string;
  metric: GoalMetric;
  target: number;
  /** The person's own number, or one the AI suggested. */
  from: "you" | "suggested";
  audience: string;
  message: string;
  action: string;
  channels: string[];
  tests: { test: string; learn: string }[];
}

/** Null for a plan made before goals existed. */
export function planGoal(sections: unknown): PlanGoal | null {
  const g = isRow(sections) ? sections.goal_plan : null;
  if (!isRow(g)) return null;
  const metric = oneOf(GOAL_METRIC_IDS, g.metric);
  const target = num(g.target);
  if (!metric || !target) return null;
  return {
    goal: STRATEGY_GOALS.find((x) => x.id === g.goal)?.label ?? "",
    statement: str(g.statement),
    why: str(g.why),
    metric,
    target,
    from: g.target_from === "you" ? "you" : "suggested",
    audience: str(g.audience),
    message: str(g.message),
    action: str(g.action),
    channels: strs(g.channels).map(platformName),
    tests: (Array.isArray(g.tests) ? g.tests.filter(isRow) : []).map((t) => ({ test: str(t.test), learn: str(t.learn) })).filter((t) => t.test),
  };
}

/** Whole percentages, each rounded by itself: rows with the same count must never show different shares, even if the total reads 99 or 101. */
export function percentages(counts: readonly number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  return counts.map((c) => (total > 0 ? Math.round((c / total) * 100) : 0));
}

export interface MixRow {
  name: string;
  posts: number;
  share: number;
  /** The share it should get, where someone set one. */
  target: number | null;
  note: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const mix = (names: readonly { name: string; target: number | null; note: string }[], of: (name: string) => number): MixRow[] => {
  const posts = names.map((n) => of(n.name));
  const shares = percentages(posts);
  return names.map((n, i) => ({ ...n, posts: posts[i]!, share: shares[i]! }));
};

/**
 * How the posts divide over the pillars. The brand's own pillars and shares count before the ones the plan suggests. A pillar
 * nobody listed still gets its row, and so does a listed one without a post: that is worth seeing.
 */
export function pillarMix(s: StrategySource, own: readonly { name: string; target: number }[]): MixRow[] {
  if (s.calendar.length === 0) return [];
  const listed = rows(s.sections, "content_pillars", "pillars").map((p) => ({ name: str(p.name), target: num(p.share), note: PILLAR_PURPOSES[str(p.purpose) as PillarPurpose] ?? "" })).filter((p) => p.name);
  const names = own.length ? own.map((o) => ({ name: o.name, target: o.target as number | null, note: listed.find((l) => same(l.name, o.name))?.note ?? "" })) : [...listed];
  for (const p of s.calendar) if (str(p.pillar) && !names.some((n) => same(n.name, p.pillar!))) names.push({ name: str(p.pillar), target: null, note: "" });
  const without = s.calendar.filter((p) => !str(p.pillar)).length;
  if (without && names.length) names.push({ name: "No pillar", target: null, note: "" });
  return mix(names, (name) => (name === "No pillar" ? without : s.calendar.filter((p) => same(p.pillar ?? "", name)).length));
}

/** Empty when the plan was made before stages existed. */
export function stageMix(s: StrategySource): (MixRow & { id: BuyerStage })[] {
  if (!s.calendar.some((p) => oneOf(BUYER_STAGE_IDS, p.stage))) return [];
  const counted = mix(BUYER_STAGES.map((x) => ({ name: x.id, target: null, note: x.hint })), (id) => s.calendar.filter((p) => p.stage === id).length);
  return counted.map((r, i) => ({ ...r, id: BUYER_STAGES[i]!.id, name: BUYER_STAGES[i]!.label }));
}

export function formatMix(s: StrategySource): MixRow[] {
  const all = Object.entries(PLAN_FORMATS).map(([id, name]) => ({ id, name, target: null, note: "" }));
  const used = all.filter((f) => s.calendar.some((p) => planFormat(p.content_type, p.platform) === f.id));
  return mix(used.map(({ name, target, note }) => ({ name, target, note })), (name) => s.calendar.filter((p) => PLAN_FORMATS[planFormat(p.content_type, p.platform)] === name).length);
}

export interface PlatformRate {
  name: string;
  posts: number;
  /** Posts a week in this plan. Null for a plan of one day, which has no rhythm. */
  perWeek: number | null;
  /** What the strategy says it should be. */
  aim: number | null;
  goal: string;
}
const WEEKS = { day: 0, week: 1, month: 30 / 7 } as const;

export function platformRates(s: StrategySource): PlatformRate[] {
  const said = rows(s.sections, "platform_strategy", "platforms").map((p) => ({ name: platformName(str(p.platform)), aim: num(p.posts_per_week), goal: str(p.goal) }));
  const names = [...new Set([...said.map((p) => p.name), ...s.calendar.map((p) => platformName(p.platform))])];
  return names.map((name) => {
    const posts = s.calendar.filter((p) => platformName(p.platform) === name).length;
    const p = said.find((x) => x.name === name);
    return { name, posts, perWeek: WEEKS[s.scope] ? Math.round((posts / WEEKS[s.scope]) * 10) / 10 : null, aim: p?.aim ?? null, goal: p?.goal ?? "" };
  });
}

const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface Timeline {
  start: string;
  end: string;
  /** Every day, in order. */
  days: string[];
  /** `from` and `to` are places in `days`. */
  campaigns: { name: string; from: number; to: number; channels: string[] }[];
  /** Posts on each day. */
  posts: number[];
}

/** The campaigns and posts on one line of days. Null when nothing in the plan has a date. */
export function planTimeline(s: StrategySource): Timeline | null {
  const campaigns = rows(s.sections, "campaign_planning", "campaigns").flatMap((c) => {
    const [from, to] = [day(c.start), day(c.end)];
    return from && to && from <= to && str(c.name) ? [{ name: str(c.name), start: from, end: to, channels: strs(c.channels).map(platformName) }] : [];
  });
  const dated = s.calendar.flatMap((p) => day(p.scheduled_date) ?? []);
  const all = [...dated, ...campaigns.flatMap((c) => [c.start, c.end])].sort();
  if (all.length === 0) return null;
  const first = all[0]!;
  // One stray date must not draw a year.
  const last = key(Math.min(at(all.at(-1)!), at(first) + 44 * DAY));
  const days = Array.from({ length: Math.round((at(last) - at(first)) / DAY) + 1 }, (_, i) => key(at(first) + i * DAY));
  const place = (d: string) => Math.min(days.length - 1, Math.round((at(d) - at(first)) / DAY));
  return {
    start: first,
    end: last,
    days,
    campaigns: campaigns.map((c) => ({ name: c.name, from: place(c.start), to: place(c.end), channels: c.channels })),
    posts: days.map((d) => dated.filter((x) => x === d).length),
  };
}

export interface GoalResults {
  /** Published posts of this plan with numbers. */
  posts: number;
  reach: number;
  engagement: number;
  clicks: number;
}

/** How far the goal is. Null when the networks do not report it, or there is nothing to report yet. */
export function goalProgress(goal: PlanGoal, results: GoalResults | null): { value: number; percent: number } | null {
  if (!results || results.posts === 0) return null;
  const m = goal.metric;
  if (m !== "reach" && m !== "engagement" && m !== "clicks") return null;
  return { value: results[m], percent: Math.min(100, Math.round((results[m] / goal.target) * 100)) };
}

// ---- the plan as a document ----------------------------------------------------------------------------

/** One line, safe inside a table and unable to start a heading or a list of its own. */
const line = (v: string) => v.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
const table = (head: string[], body: string[][]) => (body.length ? [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.map((c) => line(c) || "–").join(" | ")} |`)].join("\n") : "");
const words = (d: string | null) => (d ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(at(d))) : "Any day");
const both = (a: string, b: string) => (a && b ? `${a}${/[.!?:]\**$/.test(a) ? "" : ":"} ${b}` : a || b);

/** The whole plan as Markdown, to read, copy or keep. */
export function strategyMarkdown(s: StrategySource, title: string): string {
  const goal = planGoal(s.sections);
  const learned = planLearned(s.sections);
  const list = (items: string[]) => items.filter(Boolean).map((i) => `- ${line(i)}`).join("\n");
  const part = (name: string, body: string) => (body.trim() ? `## ${name}\n\n${body.trim()}` : "");
  const get = (section: string, k: string) => rows(s.sections, section, k);
  return [
    `# ${line(title)}`,
    s.summary?.trim() ?? "",
    part("Goal", goal ? [
      line(goal.statement),
      list([`**Target:** ${goal.target.toLocaleString("en-US")} ${GOAL_METRICS[goal.metric].label} (${goal.from === "you" ? "your number" : "suggested"})`, goal.why && `**Why:** ${goal.why}`, goal.audience && `**For:** ${goal.audience}`, goal.message && `**Message:** ${goal.message}`, goal.action && `**What people should do:** ${goal.action}`]),
    ].join("\n\n") : ""),
    part("What it learned", learned ? (learned.lessons.length ? list(learned.lessons.map((l) => both(`**${l.title}** (${platformName(l.platform)}, ${words(l.publishedAt.slice(0, 10))}) did ${l.verdict === "well" ? "better" : "worse"} than usual`, [l.lesson, l.change].filter(Boolean).join(" ")))) : learnedNothing(learned)) : ""),
    part("Campaigns", table(["Campaign", "When", "Objective", "Key message", "Channels"], get("campaign_planning", "campaigns").map((c) => [str(c.name), day(c.start) && day(c.end) ? `${words(day(c.start))} to ${words(day(c.end))}` : str(c.duration), str(c.objective), str(c.key_message), strs(c.channels).map(platformName).join(", ")]))),
    part("Content pillars", get("content_pillars", "pillars").map((p) => [`### ${line(str(p.name))}`, line(str(p.why)), list([...(num(p.share) ? [`**Share of posts:** ${num(p.share)}%`] : []), ...strs(p.example_angles)])].filter(Boolean).join("\n\n")).join("\n\n")),
    part("Platforms", table(["Platform", "Posts a week", "Role", "Goal", "Formats"], get("platform_strategy", "platforms").map((p) => [platformName(str(p.platform)), num(p.posts_per_week) !== null ? String(num(p.posts_per_week)) : str(p.cadence), str(p.role), str(p.goal), strs(p.formats).join(", ")]))),
    part("Week by week", list(get("weekly_content_strategy", "weeks").map((w) => both(`**${str(w.week)}**`, [str(w.theme), str(w.focus)].filter(Boolean).join(". "))))),
    part("Calendar", table(["Day", "Platform", "Format", "Post", "Pillar", "Stage"], s.calendar.map((p) => [words(day(p.scheduled_date)), platformName(p.platform), PLAN_FORMATS[planFormat(p.content_type, p.platform)], both(p.title, str(p.hook)), str(p.pillar), BUYER_STAGES.find((x) => x.id === p.stage)?.label ?? ""]))),
    part("Getting leads", table(["Tactic", "What to do", "How it is measured"], get("lead_generation_strategy", "tactics").map((t) => [str(t.name), str(t.description), str(t.metric)]))),
    part("Calls to action", table(["Call to action", "Where", "Why"], get("cta_strategy", "ctas").map((c) => [str(c.cta), str(c.where), str(c.rationale)]))),
    part("What we will test", list((goal?.tests ?? []).map((t) => both(t.test, t.learn)))),
  ].filter(Boolean).join("\n\n") + "\n";
}
