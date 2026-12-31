import type { Strategy, StrategySectionKey } from "@growth-os/db";
import type { BadgeTone } from "@/components/ui/Badge";

export const STATUS_META: Record<Strategy["status"], { label: string; tone: BadgeTone }> = {
  processing: { label: "Generating", tone: "blue" },
  completed: { label: "Awaiting approval", tone: "orange" },
  approved: { label: "Approved", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

export const SCOPE_OPTIONS = [
  { value: "day", label: "Day", hint: "One day, one focused push" },
  { value: "week", label: "Week", hint: "Seven days of posts" },
  { value: "month", label: "Month", hint: "A full month plan" },
] as const;

export const PLATFORM_OPTIONS = [
  { value: "", label: "All platforms" },
  { value: "instagram", label: "Instagram" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "facebook", label: "Facebook" },
  { value: "x", label: "X" },
  { value: "youtube", label: "YouTube" },
] as const;

export const CONTENT_TYPES = [
  { value: "", label: "Any" },
  { value: "Single image", label: "Single image" },
  { value: "Carousel", label: "Carousel" },
  { value: "Short video", label: "Short video" },
  { value: "Text post", label: "Text post" },
] as const;

/** The tabs of one strategy. Its posts and the platform strategy show above them. */
export type TabKey = Exclude<StrategySectionKey, "platform_strategy">;

export const TABS: { key: TabKey; label: string; color: string }[] = [
  { key: "goal_plan", label: "Goal", color: "var(--accent-blue)" },
  { key: "campaign_planning", label: "Campaign planning", color: "var(--accent-green)" },
  { key: "weekly_content_strategy", label: "Weekly content", color: "var(--accent-blue)" },
  { key: "content_pillars", label: "Content pillars", color: "var(--accent-orange)" },
  { key: "lead_generation_strategy", label: "Lead generation", color: "var(--accent-green)" },
  { key: "cta_strategy", label: "CTA strategy", color: "var(--accent-orange)" },
];

export const localCalendarDate = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
