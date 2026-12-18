import React from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import type { DashboardDay } from "@/lib/dashboard-data";

/** Seven columns, today first, with up to three post titles under each day. */
export function ThisWeekStrip({ week }: { week: DashboardDay[] }) {
  return (
    <Card className="!p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-medium text-foreground">This week</h2>
        <Link href="/calendar" className="text-xs text-primary hover:underline">
          Full calendar &rarr;
        </Link>
      </div>
      <div className="overflow-x-auto">
        <div className="grid grid-cols-7 gap-2 min-w-[520px]">
          {week.map((d) => (
            <div key={d.key} className="min-h-[96px] min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground text-center mb-1.5">{d.label}</div>
              <div className="space-y-1">
                {d.items.slice(0, 3).map((it, i) => (
                  <div key={i} className="panel !p-1.5 text-[10px] leading-tight truncate text-foreground" title={it.title}>
                    {it.title}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
