import { formatDistanceToNow } from "date-fns";
import type { TrendWatchStatus } from "@growth-os/db";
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

export const WATCH_STATUS_META: Record<TrendWatchStatus, { label: string; tone: BadgeTone }> = {
  active: { label: "Active", tone: "green" },
  paused: { label: "Paused", tone: "grey" },
  budget_paused: { label: "Budget paused", tone: "orange" },
};

export function formatRelativeTime(iso: string | null | undefined, fallback = "Never"): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  return formatDistanceToNow(date, { addSuffix: true });
}

export function formatFrequency(minutes: number): string {
  return FREQUENCY_LABELS[minutes] ?? `Every ${minutes} min`;
}

