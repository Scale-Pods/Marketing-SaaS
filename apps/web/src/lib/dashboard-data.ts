/** What the dashboard shows, whether it comes from the database or from the sample set. */
export interface DashboardDay {
  key: string;
  label: string;
  items: { title: string; platform: string }[];
}

export interface DashboardActivity {
  id: string;
  title: string;
  /** Content written for no particular platform (and not yet posted) has none. */
  platform: string | null;
  status: string;
}

export interface DashboardData {
  approvedCount: number;
  publishedThisMonth: number;
  totalEngagement: number;
  pendingReviewCount: number;
  week: DashboardDay[];
  recent: DashboardActivity[];
  /** Platforms with a working connection. */
  live: string[];
}

export const DASHBOARD_PLATFORMS = ["instagram", "facebook", "linkedin", "youtube"] as const;

/** Today and the six days after it, empty. `key` is YYYY-MM-DD. */
export function emptyWeek(today = new Date()): DashboardDay[] {
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start + i * 86_400_000);
    return { key: d.toISOString().slice(0, 10), label: d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }), items: [] };
  });
}
