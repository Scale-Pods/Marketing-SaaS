import type { TrendSignal } from "@growth-os/db";

/** Brand colours for the source badges. White text sits on every one of them. */
const SOURCE_COLOR: Record<string, string> = {
  Reddit: "#FF4500",
  Instagram: "#C13584",
  YouTube: "#E00000",
  "Google Search": "#4285F4",
  "Google Trends": "#1A73E8",
  TikTok: "#0B8F8C",
  X: "#3B3B40",
  LinkedIn: "#0A66C2",
  "Google News": "#D93025",
  "Hacker News": "#E8590C",
};

export function sourceColor(source: string): string {
  return SOURCE_COLOR[source] ?? "#52525B";
}

/** Where each source sits in the scan dialog. */
export const SOURCE_GROUPS: { title: string; hint: string; sources: string[] }[] = [
  { title: "Social platforms", hint: "What people are posting and watching", sources: ["Reddit", "Instagram", "YouTube", "TikTok", "X", "LinkedIn"] },
  { title: "Search and news", hint: "What people are searching for and reading", sources: ["Google Search", "Google Trends", "Google News", "Hacker News"] },
];

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? compact.format(v) : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : null);

/** A few small facts about a signal (views, likes, who posted it), read from what the source returned. */
export function signalFacts(sig: Pick<TrendSignal, "meta">): string[] {
  const m = sig.meta ?? {};
  const out: string[] = [];
  const views = num(m.plays) ?? num(m.views);
  if (views) out.push(`${views} views`);
  const likes = num(m.likes);
  if (likes) out.push(`${likes} likes`);
  const comments = num(m.comments);
  if (comments) out.push(`${comments} comments`);
  const points = num(m.points);
  if (points) out.push(`${points} points`);
  const retweets = num(m.retweets);
  if (retweets) out.push(`${retweets} reposts`);
  if (typeof m.growth_percent === "number") out.push(`${m.growth_percent > 0 ? "+" : ""}${m.growth_percent}% in 30 days`);
  const sub = str(m.subreddit);
  if (sub) out.push(`r/${sub}`);
  const who = str(m.channel) ?? str(m.author);
  if (who) out.push(who.startsWith("@") ? who : `@${who}`);
  return out.slice(0, 4);
}
