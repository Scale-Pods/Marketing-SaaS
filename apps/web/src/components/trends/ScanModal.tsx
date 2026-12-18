"use client";

import { useMemo, useState } from "react";
import { Coins, PlayCircle } from "lucide-react";
import { clsx } from "clsx";
import { DEFAULT_TREND_COUNT, FREE_TREND_SOURCES, TREND_SOURCES, TREND_SOURCES_WITHOUT_COUNT, estimateTrendScanCredits, type TrendSource } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { SOURCE_GROUPS, sourceColor } from "./trend-sources";

interface ScanModalProps {
  open: boolean;
  onClose: () => void;
  busy: boolean;
  brandName: string;
  /** The topics in the brand's Intelligence report: what the scan will search for. */
  topics: string[];
  onStart: (sources: TrendSource[], counts: Partial<Record<TrendSource, number>>, topics: string[]) => void;
}

/** The manual scan dialog: which sources to read, how many results from each, and what it will cost before anything is spent. */
export function ScanModal({ open, onClose, busy, brandName, topics, onStart }: ScanModalProps) {
  const [selected, setSelected] = useState<Set<TrendSource>>(() => new Set(TREND_SOURCES));
  // Topics the customer switched off; everything in the report is on by default.
  const [offTopics, setOffTopics] = useState<Set<string>>(new Set());
  const chosenTopics = topics.filter((t) => !offTopics.has(t));
  const allSelected = selected.size === TREND_SOURCES.length;
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries(TREND_SOURCES.map((s) => [s, DEFAULT_TREND_COUNT])));

  const chosen = useMemo(() => TREND_SOURCES.filter((s) => selected.has(s)), [selected]);
  const estimate = chosen.length ? estimateTrendScanCredits(chosen, counts) : 0;

  const toggle = (s: TrendSource) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });

  const toggleTopic = (t: string) =>
    setOffTopics((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });

  function start() {
    const payload: Partial<Record<TrendSource, number>> = {};
    for (const s of chosen) if (!TREND_SOURCES_WITHOUT_COUNT.includes(s)) payload[s] = counts[s];
    onStart(chosen, payload, chosenTopics);
  }

  return (
    <Modal open={open} onClose={onClose} title="Run manual scan" size="lg">
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          Choose where to look for {brandName}, and how many results to read from each before the AI ranks them by relevance.
        </p>

        <section className="space-y-2" aria-label="Search topics">
          <div>
            <h3 className="text-sm font-semibold text-foreground">What to search for</h3>
            <p className="text-xs text-muted-foreground">Topics from your Intelligence report. Switch off the ones you do not want this time.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {topics.map((t) => {
              const on = !offTopics.has(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleTopic(t)}
                  className={clsx(
                    "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                    on ? "border-primary/60 bg-primary/15 text-primary" : "border-border bg-fill-tertiary text-muted-foreground line-through",
                  )}
                >
                  {t}
                </button>
              );
            })}
          </div>
          {chosenTopics.length === 0 && <p className="text-xs text-destructive">Keep at least one topic on.</p>}
        </section>

        <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
          <span className="text-xs text-muted-foreground">
            {selected.size} of {TREND_SOURCES.length} sources selected
          </span>
          <button
            type="button"
            onClick={() => setSelected(allSelected ? new Set() : new Set(TREND_SOURCES))}
            className="btn-ghost !px-3 !py-1.5 text-xs"
          >
            {allSelected ? "Clear all" : "Select all"}
          </button>
        </div>

        {SOURCE_GROUPS.map((group) => (
          <section key={group.title} className="space-y-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">{group.title}</h3>
              <p className="text-xs text-muted-foreground">{group.hint}</p>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {group.sources.map((name) => {
                const s = name as TrendSource;
                const checked = selected.has(s);
                const free = FREE_TREND_SOURCES.includes(s);
                const noCount = TREND_SOURCES_WITHOUT_COUNT.includes(s);
                return (
                  <div key={s} className={clsx("panel flex min-h-[48px] items-center justify-between gap-3 px-3 py-2", checked && "ring-1 ring-primary/60")}>
                    <label className="flex flex-1 cursor-pointer items-center gap-2.5">
                      <input type="checkbox" checked={checked} onChange={() => toggle(s)} className="h-4 w-4 accent-primary" />
                      <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: sourceColor(s), opacity: checked ? 1 : 0.5 }}>
                        {s}
                      </span>
                      {free && <span className="text-[10px] font-semibold text-primary">Free</span>}
                    </label>
                    {noCount ? (
                      <span className="shrink-0 text-[11px] text-muted-foreground">Live data, no count</span>
                    ) : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <label htmlFor={`scan-count-${s}`} className="text-[11px] text-muted-foreground">
                          Results
                        </label>
                        <input
                          id={`scan-count-${s}`}
                          type="number"
                          min={1}
                          max={50}
                          disabled={!checked}
                          value={counts[s]}
                          onChange={(e) => setCounts((c) => ({ ...c, [s]: Math.max(1, Math.min(50, Math.round(Number(e.target.value)) || 1)) }))}
                          className="input !min-h-[34px] !w-16 !px-2 !py-1 text-center !text-xs disabled:opacity-40"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="panel inline-flex items-center gap-1.5 !rounded-full px-3 py-1.5 text-xs font-medium text-primary">
            <Coins className="h-3.5 w-3.5" />
            {chosen.length ? `About ${estimate} credits` : "Choose sources to see the cost"}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} type="button">
              Cancel
            </Button>
            <Button onClick={start} loading={busy} disabled={chosen.length === 0 || chosenTopics.length === 0} type="button">
              <PlayCircle className="mr-1.5 h-4 w-4" /> Start scan
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
