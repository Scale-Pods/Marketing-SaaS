/**
 * TEMPORARY made-up numbers, shown only while a brand has nothing scheduled or published, so the dashboard can be
 * seen filled in. The page labels them "Sample data". Delete this file (and its one use) before launch.
 */
import { emptyWeek, type DashboardData } from "./dashboard-data";

export function sampleDashboard(today = new Date()): DashboardData {
  const week = emptyWeek(today);
  const plan: [number, string, string][] = [
    [0, "instagram", "5 tasks to stop doing by hand"],
    [0, "linkedin", "What we shipped this month"],
    [1, "facebook", "Customer story: hours saved every week"],
    [2, "linkedin", "Myth vs fact: AI at work"],
    [3, "instagram", "Behind the build"],
    [3, "youtube", "Two-minute product walkthrough"],
    [4, "linkedin", "Quick tip: batch your replies"],
    [5, "instagram", "Ask us anything"],
  ];
  for (const [day, platform, title] of plan) week[day]!.items.push({ platform, title });
  return {
    approvedCount: 6,
    publishedThisMonth: 14,
    totalEngagement: 1284,
    pendingReviewCount: 3,
    week,
    recent: [
      { id: "sample-1", platform: "instagram", title: "5 tasks to stop doing by hand", status: "scheduled" },
      { id: "sample-2", platform: "linkedin", title: "Myth vs fact: AI at work", status: "approved" },
      { id: "sample-3", platform: "facebook", title: "Customer story: hours saved every week", status: "in_review" },
      { id: "sample-4", platform: "youtube", title: "Two-minute product walkthrough", status: "published" },
    ],
    live: ["instagram", "facebook", "linkedin"],
  };
}
