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
  onStart: (sources: TrendSource[], counts: Partial<Record<TrendSource, number>>) => void;
}

/** The manual scan dialog: which sources to read, how many results from each, and what it will cost before anything is spent. */
export function ScanModal({ open, onClose, busy, brandName, onStart }: ScanModalProps) {
  const [selected, setSelected] = useState<Set<TrendSource>>(() => new Set(TREND_SOURCES));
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

  function start() {
    const payload: Partial<Record<TrendSource, number>> = {};
    for (const s of chosen) if (!TREND_SOURCES_WITHOUT_COUNT.includes(s)) payload[s] = counts[s];
    onStart(chosen, payload);
  }

  return (
    <Modal open={open} onClose={onClose} title="Run manual scan" size="lg">
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          Choose where to look for {brandName}, and how many results to read from each before the AI ranks them by relevance.
        </p>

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
            <Button onClick={start} loading={busy} disabled={chosen.length === 0} type="button">
              <PlayCircle className="mr-1.5 h-4 w-4" /> Start scan
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
