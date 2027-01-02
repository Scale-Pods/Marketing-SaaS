"use client";

import { creditsText } from "@growth-os/shared";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing, Clock, Coins, Plus, Zap } from "lucide-react";
import type { Brand, TrendWatch, TrendWatchRun } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { WatchFormModal } from "./WatchFormModal";
import { formatFrequency, formatRelativeTime, nextCheck, watchStatus } from "./watch-utils";

interface WatchListProps {
  brands: Brand[];
  defaultBrandId: string | null;
  watches: TrendWatch[];
  latestRuns: Record<string, Pick<TrendWatchRun, "status">>;
  /** New stories per watch in the last 24 hours. */
  recentCounts: Record<string, number>;
  suggestedKeywordsByBrand: Record<string, string[]>;
}

export function WatchList({ brands, defaultBrandId, watches, latestRuns, recentCounts, suggestedKeywordsByBrand }: WatchListProps) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);

  if (!defaultBrandId || brands.length === 0) {
    return <EmptyState icon={<BellRing className="h-5 w-5" />} title="Create a brand first" hint="Watch items belong to a brand. Add a brand, then come back." />;
  }

  const newButton = (
    <Button onClick={() => setCreating(true)} className="min-h-[40px]">
      <Plus className="mr-1.5 h-4 w-4" /> New watch item
    </Button>
  );

  return (
    <div className="space-y-5">
      {watches.length === 0 ? (
        <EmptyState
          icon={<BellRing className="h-6 w-6" />}
          title="No watch items yet"
          hint="Create a watch item for a topic you care about: a competitor, a product, or your own brand. It is checked on the schedule you pick."
          action={newButton}
        />
      ) : (
        <>
          <div className="flex justify-end">{newButton}</div>
          <div className="grid gap-4 md:grid-cols-2">
            {watches.map((w) => {
              const status = watchStatus(w, latestRuns[w.id]);
              return (
                <Link key={w.id} href={`/trend-alerts/${w.id}`} className="card block p-5 transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <h2 className="text-base font-semibold text-foreground">{w.name}</h2>
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </div>
                  <p className="mb-3 line-clamp-2 text-sm text-muted-foreground">{w.description || `Watching: ${w.keywords.join(", ")}`}</p>
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {w.sources.map((s) => (
                      <Badge key={s} tone="grey">
                        {s}
                      </Badge>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1.5">
                      <Clock className="h-3 w-3" /> {formatFrequency(w.frequency_minutes)}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Zap className="h-3 w-3" /> {recentCounts[w.id] ?? 0} new in 24h
                    </div>
                    <div>Last check: {formatRelativeTime(w.last_run_at, "not yet")}</div>
                    <div>Next: {nextCheck(w)}</div>
                    <div className="col-span-2 flex items-center gap-1.5">
                      <Coins className="h-3 w-3" /> {w.spent_credits_month} of {creditsText(w.monthly_budget_credits)} this month
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </>
      )}

      <WatchFormModal
        open={creating}
        onClose={() => setCreating(false)}
        brands={brands}
        defaultBrandId={defaultBrandId}
        suggestedKeywordsByBrand={suggestedKeywordsByBrand}
        onSaved={(id) => router.push(`/trend-alerts/${id}`)}
      />
    </div>
  );
}
