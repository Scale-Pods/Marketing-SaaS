import { creditsText } from "@growth-os/shared";
import { BarChart3 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";

export interface FeatureUsageRow {
  feature: string;
  credits: number;
}

export function UsageByFeatureCard({
  usage = [],
}: {
  usage?: FeatureUsageRow[];
}) {
  const max = Math.max(1, ...usage.map((u) => u.credits));

  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Usage by feature (this month)
          </h2>
          <p className="text-xs text-muted-foreground">
            Credits spent across AI Studio, Carousel Studio, Strategy, and Trend Alerts.
          </p>
        </div>
        <BarChart3 className="h-4 w-4 text-primary" />
      </div>

      {usage.length === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="No feature usage recorded this month"
          hint="Credits used by each tool will break down here as you run jobs."
          className="p-6"
        />
      ) : (
        <div className="space-y-3">
          {usage.map((u) => {
            const pct = Math.round((u.credits / max) * 100);
            return (
              <div key={u.feature} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">{u.feature}</span>
                  <span className="font-mono text-muted-foreground">
                    {creditsText(u.credits)}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-fill-tertiary">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
