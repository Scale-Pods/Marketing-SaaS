import React from "react";
import { MetricTile } from "@/components/ui/MetricTile";
import { Clock, FileCheck, Send, Zap } from "lucide-react";
import type { DashboardData } from "@/lib/dashboard-data";

export function DashboardMetrics({ data }: { data: DashboardData }) {
  const tiles = [
    { label: "Approved & ready", value: data.approvedCount, accent: "green", icon: <FileCheck /> },
    { label: "Published this month", value: data.publishedThisMonth, accent: "blue", icon: <Send /> },
    { label: "Total engagement", value: data.totalEngagement, accent: "blue", icon: <Zap /> },
    { label: "Pending review", value: data.pendingReviewCount, accent: "orange", icon: <Clock /> },
  ] as const;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {tiles.map((t) => (
        <MetricTile key={t.label} label={t.label} value={t.value.toLocaleString("en-US")} accent={t.accent} icon={t.icon} />
      ))}
    </div>
  );
}
