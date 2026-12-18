import { formatDistanceToNow } from "date-fns";
import type { TrendWatch, TrendWatchRun } from "@growth-os/db";
import type { BadgeTone } from "@/components/ui/Badge";

export const FREQUENCY_LABELS: Record<number, string> = {
  30: "Every 30 minutes",
  60: "Every hour",
  120: "Every 2 hours",
  240: "Every 4 hours",
  720: "Every 12 hours",
  1440: "Once a day",
};

export const WORKING_SOURCES = new Set(["Google News", "RSS", "Reddit", "Web", "YouTube"]);

export const SOURCE_HINTS: Record<string, string> = {
  "Google News": "Press and blog coverage. Free.",
  RSS: "Your own feed addresses. Free.",
  Reddit: "What people are saying in communities.",
  Web: "Google Search results.",
  YouTube: "New videos on the topic.",
};

/** How much the AI lets through (0 to 100 relevance). */
export const STRICTNESS = [
  { value: 45, label: "Broad", hint: "More stories, including loosely related ones." },
  { value: 60, label: "Balanced", hint: "Stories that are clearly about your topic." },
  { value: 75, label: "Strict", hint: "Only strong, direct matches." },
] as const;

/** One badge for a watch: what is happening with it right now. */
export function watchStatus(watch: TrendWatch, latestRun?: Pick<TrendWatchRun, "status"> | null): { label: string; tone: BadgeTone } {
  if (latestRun?.status === "running") return { label: "Checking now", tone: "blue" };
  if (watch.status === "paused") return { label: "Paused", tone: "grey" };
  if (watch.status === "budget_paused") return { label: "Monthly budget reached", tone: "orange" };
  if (latestRun?.status === "failed") return { label: "Last check failed", tone: "orange" };
  return { label: "Active", tone: "green" };
}

export function formatRelativeTime(iso: string | null | undefined, fallback = "Never"): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  return formatDistanceToNow(date, { addSuffix: true });
}

export function formatFrequency(minutes: number): string {
  return FREQUENCY_LABELS[minutes] ?? `Every ${minutes} min`;
}

/** "5m ago", "2h ago", "3d ago": short enough for a large tile. */
export function shortAgo(iso: string | null | undefined): string {
  const at = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(at)) return "Not yet";
  const mins = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  return mins < 48 * 60 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`;
}

export function nextCheck(watch: TrendWatch): string {
  if (watch.status !== "active") return "paused";
  const at = new Date(watch.next_run_at).getTime();
  return Number.isNaN(at) || at <= Date.now() ? "due now" : formatDistanceToNow(at, { addSuffix: true });
}

/** Story links come from the outside world: only web addresses become links. */
export const webLink = (url: string | null | undefined): string | null => (url && /^https?:\/\//i.test(url) ? url : null);
