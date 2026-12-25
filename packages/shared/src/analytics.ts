/** Post analytics: the arithmetic the worker and the screen share. A number a platform did not report stays null. */

export interface AnalyticsRow {
  id: string;
  title: string;
  platform: string;
  publishedAt: string;
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  videoViews: number | null;
  clicks: number | null;
  engagement: number;
  engagementRate: number | null;
}

/** How far back the sync re-reads a post, and how many posts per channel in one run. */
export const ANALYTICS_SYNC_DAYS = 90;
export const ANALYTICS_SYNC_MAX_POSTS = 200;

export function engagementOf(m: { likes: number | null; comments: number | null; shares: number | null; saves: number | null }): number {
  return (m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saves ?? 0);
}

/** Engagement per person reached, or per impression when reach is not reported. Four decimals. */
export function engagementRate(engagement: number, reach: number | null, impressions: number | null): number | null {
  const base = reach || impressions;
  return base ? Math.round((engagement / base) * 10_000) / 10_000 : null;
}

const viewsOf = (r: AnalyticsRow) => r.videoViews ?? r.impressions ?? r.reach ?? 0;

export interface AnalyticsSummary {
  metrics: { totalEngagement: number; likes: number; comments: number; views: number } | null;
  byPlatform: { platform: string; engagement: number }[];
  /** Engagement of the posts that went out on each day (UTC). */
  trend: { date: string; engagement: number }[];
  topPosts: { id: string; title: string; platform: string; publishedAt: string; engagement: number; likes: number; comments: number; views: number }[];
  /** Every channel in the data, whatever the filter. */
  platforms: string[];
}

export function filterByChannel(rows: AnalyticsRow[], channel: string): AnalyticsRow[] {
  return channel === "all" ? rows : rows.filter((r) => r.platform === channel);
}

export function summarizeAnalytics(rows: AnalyticsRow[], channel: string): AnalyticsSummary {
  const picked = filterByChannel(rows, channel);
  const platform = new Map<string, number>();
  const day = new Map<string, number>();
  const total = { totalEngagement: 0, likes: 0, comments: 0, views: 0 };
  for (const r of picked) {
    total.totalEngagement += r.engagement;
    total.likes += r.likes ?? 0;
    total.comments += r.comments ?? 0;
    total.views += viewsOf(r);
    platform.set(r.platform, (platform.get(r.platform) ?? 0) + r.engagement);
    const date = r.publishedAt.slice(0, 10);
    day.set(date, (day.get(date) ?? 0) + r.engagement);
  }
  return {
    metrics: picked.length ? total : null,
    byPlatform: [...platform].map(([p, engagement]) => ({ platform: p, engagement })).sort((a, b) => b.engagement - a.engagement),
    trend: [...day].map(([date, engagement]) => ({ date, engagement })).sort((a, b) => a.date.localeCompare(b.date)),
    topPosts: [...picked]
      .sort((a, b) => b.engagement - a.engagement)
      .slice(0, 10)
      .map((r) => ({ id: r.id, title: r.title, platform: r.platform, publishedAt: r.publishedAt, engagement: r.engagement, likes: r.likes ?? 0, comments: r.comments ?? 0, views: viewsOf(r) })),
    platforms: [...new Set(rows.map((r) => r.platform))].sort(),
  };
}

/** One CSV field. Text a spreadsheet would run as a formula gets a leading apostrophe. */
function csvText(value: string): string {
  const oneLine = value.replace(/\r?\n/g, " ");
  const safe = /^\s*[=+\-@\t]/.test(oneLine) ? `'${oneLine}` : oneLine;
  return /[",]/.test(safe) || safe !== oneLine ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function analyticsCsv(rows: AnalyticsRow[]): string {
  const head = "Published (UTC),Channel,Post,Impressions,Reach,Likes,Comments,Shares,Saves,Video views,Clicks,Engagement,Engagement rate";
  const lines = rows.map((r) =>
    [r.publishedAt, csvText(r.platform), csvText(r.title), r.impressions, r.reach, r.likes, r.comments, r.shares, r.saves, r.videoViews, r.clicks, r.engagement, r.engagementRate]
      .map((v) => v ?? "")
      .join(","),
  );
  return [head, ...lines].join("\r\n");
}

export type AnalyticsRangeKey = "7d" | "30d" | "90d" | "custom";

const DAY_MS = 86_400_000;
const DAYS: Record<string, number> = { "7d": 7, "30d": 30, "90d": 90 };

function dayStart(value: string | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== value ? null : t;
}

/** The dates a screen asks for, in whole UTC days. Anything unreadable falls back to the last 30 days. */
export function analyticsRange(input: { range?: string; from?: string; to?: string }, now: Date): { range: AnalyticsRangeKey; from: string; to: string } {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const iso = (start: number, end: number) => ({ from: new Date(start).toISOString(), to: new Date(end + DAY_MS - 1).toISOString() });
  if (input.range === "custom") {
    const a = dayStart(input.from);
    const b = dayStart(input.to);
    if (a !== null && b !== null) return { range: "custom", ...iso(Math.min(a, b), Math.max(a, b)) };
  }
  const range = (input.range && input.range in DAYS ? input.range : "30d") as AnalyticsRangeKey;
  return { range, ...iso(today - (DAYS[range]! - 1) * DAY_MS, today) };
}

// ---- AI insights ----
/** Fewer posts than this and any advice would be guesswork. */
export const INSIGHTS_MIN_POSTS = 10;
/** The insights look at what went out in this many days. */
export const INSIGHTS_DAYS = 90;

export const INSIGHT_SCORES = { hooks: "Opening lines", captions: "Captions", calls_to_action: "Calls to action", variety: "Variety" } as const;

export interface InsightsContent {
  summary: string;
  hooks: string[];
  /** 0 to 10, the AI's own view. */
  scores: Partial<Record<keyof typeof INSIGHT_SCORES, number>>;
  audience: { label: string; text: string }[];
}

export interface BestTime {
  platform: string;
  /** 0 is Sunday. */
  day: number;
  /** The three hours that start here. */
  fromHour: number;
  posts: number;
  average: number;
}

/**
 * When a channel's posts have done best, worked out from the numbers: the weekday and three-hour block with the highest
 * average. A block needs two posts, and a channel five, so that one lucky post decides nothing. `parts` gives the day and
 * hour in the reader's own time.
 */
export function bestPostingTimes(posts: { platform: string; publishedAt: string; engagement: number }[], parts: (iso: string) => { day: number; hour: number }): BestTime[] {
  const channels = new Map<string, Map<string, number[]>>();
  for (const p of posts) {
    const { day, hour } = parts(p.publishedAt);
    const slots = channels.get(p.platform) ?? new Map<string, number[]>();
    const key = `${day}:${Math.floor(hour / 3) * 3}`;
    slots.set(key, [...(slots.get(key) ?? []), p.engagement]);
    channels.set(p.platform, slots);
  }
  const best: BestTime[] = [];
  for (const [platform, slots] of channels) {
    if ([...slots.values()].reduce((n, s) => n + s.length, 0) < 5) continue;
    const ranked = [...slots]
      .filter(([, s]) => s.length >= 2)
      .map(([key, s]) => {
        const [day, fromHour] = key.split(":").map(Number) as [number, number];
        return { platform, day, fromHour, posts: s.length, average: Math.round(s.reduce((a, b) => a + b, 0) / s.length) };
      })
      .sort((a, b) => b.average - a.average || b.posts - a.posts);
    if (ranked[0]) best.push(ranked[0]);
  }
  return best.sort((a, b) => a.platform.localeCompare(b.platform));
}
