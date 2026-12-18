import { Clock } from "lucide-react";
import type { TrendWatchRun } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatRelativeTime } from "./watch-utils";

const TONE: Record<TrendWatchRun["status"], BadgeTone> = { done: "green", running: "blue", failed: "orange", skipped: "grey" };

export function HistoryTab({ runs }: { runs: TrendWatchRun[] }) {
  if (runs.length === 0) return <EmptyState icon={<Clock className="h-5 w-5" />} title="No checks yet" hint="Every scheduled or manual check is listed here with what it found and what it cost." />;

  return (
    <Card className="overflow-x-auto !p-0">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            {["When", "Status", "Collected", "New", "New stories", "Alerts", "Credits"].map((h) => (
              <th key={h} className="px-4 py-2.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const sources = Object.entries(r.source_status ?? {});
            return (
              <tr key={r.id} className="border-t border-border/50 align-top">
                <td className="whitespace-nowrap px-4 py-2" title={new Date(r.started_at).toLocaleString()}>
                  {formatRelativeTime(r.started_at)} {r.trigger === "manual" && <span className="text-xs text-muted-foreground">manual</span>}
                </td>
                <td className="px-4 py-2">
                  <Badge tone={TONE[r.status]}>{r.status}</Badge>
                  {r.error_message && <p className="mt-1 max-w-xs text-xs text-destructive">{r.error_message}</p>}
                  {sources
                    .filter(([, v]) => !v.ok)
                    .map(([k, v]) => (
                      <p key={k} className="mt-1 max-w-xs text-xs text-muted-foreground">
                        {k}: {v.reason ?? "failed"}
                      </p>
                    ))}
                </td>
                <td className="px-4 py-2 tabular-nums" title={sources.map(([k, v]) => `${k}: ${v.ok ? (v.items ?? 0) : "failed"}`).join("\n")}>
                  {r.found}
                </td>
                <td className="px-4 py-2 tabular-nums">{r.new_items}</td>
                <td className="px-4 py-2 tabular-nums">{r.kept}</td>
                <td className="px-4 py-2 tabular-nums">{r.alerts}</td>
                <td className="px-4 py-2 tabular-nums">{r.credits_spent}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
