import React from "react";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import type { DashboardActivity } from "@/lib/dashboard-data";

export function RecentActivity({ rows }: { rows: DashboardActivity[] }) {
  return (
    <div className="panel p-5">
      <h2 className="text-sm font-medium text-foreground mb-3">Recent activity</h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing yet.</p>
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <div key={r.id} className="flex items-center gap-2.5">
              <PlatformBadge platform={r.platform} size="sm" />
              <div className="min-w-0 flex-1 text-xs font-medium text-foreground truncate">{r.title}</div>
              <span className="shrink-0 text-[10px] capitalize text-muted-foreground">{r.status.replace(/_/g, " ")}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
