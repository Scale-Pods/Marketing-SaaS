"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, TrendingUp } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { clsx } from "clsx";
import { TREND_PAGE_SIZE, type TrendRange } from "@growth-os/shared";
import type { TrendSignal } from "@growth-os/db";
import { EmptyState } from "@/components/ui/EmptyState";
import { listTrendSignalsAction } from "@/app/(app)/trends/actions";
import { SignalCard } from "./SignalCard";
import { sourceColor } from "./trend-sources";

export interface SignalQuery {
  brandId: string;
  range: TrendRange;
  from?: string;
  to?: string;
  runId?: string;
}

interface SignalListProps {
  query: SignalQuery;
  businessName: string;
  showDate: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (sig: TrendSignal) => void;
  /** Changes when something outside the query changed what is in the database (a scan just finished). */
  refreshKey?: string;
  /** Called after each load of a new list, with how many signals there are and the first of them (the strongest). */
  onLoaded?: (total: number, first: TrendSignal[]) => void;
  emptyTitle?: string;
  emptyHint?: string;
}

/**
 * A page of signals with source chips and "Load more". Used for the main view and for every expanded History row,
 * so they look and behave the same. It fetches its own pages: the browser never holds more than what was asked for.
 */
export function SignalList({ query, businessName, showDate, selectedIds, onToggleSelect, refreshKey, onLoaded, emptyTitle, emptyHint }: SignalListProps) {
  const [source, setSource] = useState<string | null>(null);
  const [items, setItems] = useState<TrendSignal[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answers can arrive out of order when filters change quickly: only the newest request may update the screen.
  const requestId = useRef(0);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  const queryKey = JSON.stringify(query);

  const fetchPage = useCallback(
    async (offset: number) => {
      const id = ++requestId.current;
      const res = await listTrendSignalsAction({ ...JSON.parse(queryKey), source: source ?? undefined, offset });
      if (id !== requestId.current) return null;
      return res;
    },
    [queryKey, source],
  );

  // A new query or a new source starts again from the first page.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchPage(0).then((res) => {
      if (cancelled || !res) return;
      setLoading(false);
      if (!res.ok) return setError(res.error.message);
      setItems(res.data.items);
      setCounts(res.data.counts);
      setTotal(res.data.total);
      setHasMore(res.data.hasMore);
      onLoadedRef.current?.(res.data.total, res.data.items);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchPage, refreshKey]);

  // Changing the date range or the scan clears the source filter: it may not exist in the new window.
  useEffect(() => setSource(null), [queryKey]);

  async function loadMore() {
    setLoadingMore(true);
    const res = await fetchPage(items.length);
    setLoadingMore(false);
    if (!res) return;
    if (!res.ok) return setError(res.error.message);
    setItems((prev) => {
      const seen = new Set(prev.map((s) => s.id));
      return [...prev, ...res.data.items.filter((s) => !seen.has(s.id))];
    });
    setHasMore(res.data.hasMore);
  }

  const sources = Object.keys(counts).sort((a, b) => counts[b]! - counts[a]!);
  const shownTotal = source ? counts[source] ?? items.length : total;

  if (loading && items.length === 0) {
    return (
      <div className="card divide-y divide-border/40 p-2" role="status" aria-label="Loading signals">
        {["w-3/5", "w-2/5", "w-1/2", "w-3/5"].map((width, i) => (
          <div key={i} className="space-y-2.5 p-4">
            <div className={`skeleton h-3.5 ${width}`} style={{ animationDelay: `${i * 90}ms` }} />
            <div className="skeleton h-2.5 w-4/5" style={{ animationDelay: `${i * 90}ms` }} />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="panel flex items-start gap-2 !bg-destructive/10 p-3 text-xs text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (total === 0 && !source) {
    return <EmptyState icon={<TrendingUp className="h-5 w-5" />} title={emptyTitle ?? "No signals here"} hint={emptyHint} />;
  }

  return (
    <div className={clsx("space-y-4 transition-opacity", loading && "opacity-60")}>
      {sources.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by source">
          <button
            type="button"
            onClick={() => setSource(null)}
            aria-pressed={!source}
            className={clsx(
              "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
              !source ? "border-secondary bg-secondary text-white" : "border-border bg-fill-secondary text-foreground hover:bg-fill-primary",
            )}
          >
            All <span className="opacity-80">({total})</span>
          </button>
          {sources.map((s) => {
            const active = source === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setSource(s)}
                aria-pressed={active}
                className={clsx(
                  "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  active ? "text-white" : "border-border bg-fill-secondary text-foreground hover:bg-fill-primary",
                )}
                style={active ? { background: sourceColor(s), borderColor: sourceColor(s) } : undefined}
              >
                {s} <span className="opacity-80">({counts[s]})</span>
              </button>
            );
          })}
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState icon={<TrendingUp className="h-5 w-5" />} title="No signals for this source" />
      ) : (
        <>
          <div className="arrive grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {items.map((s) => (
              <SignalCard key={s.id} sig={s} businessName={businessName} showDate={showDate} selected={selectedIds.has(s.id)} onToggleSelect={() => onToggleSelect(s)} />
            ))}
          </div>
          {hasMore && (
            <div className="flex flex-col items-center gap-2 pt-1">
              <span className="text-xs text-muted-foreground">
                Showing {items.length} of {shownTotal}
              </span>
              <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="btn-ghost !px-4 !py-2 text-xs">
                {loadingMore && <Spinner className="h-3.5 w-3.5" />}
                Load {Math.min(TREND_PAGE_SIZE, Math.max(1, shownTotal - items.length))} more
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
