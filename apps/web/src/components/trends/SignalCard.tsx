"use client";

import Link from "next/link";
import { Check, ExternalLink, TrendingUp, Wand2 } from "lucide-react";
import { clsx } from "clsx";
import type { TrendSignal } from "@growth-os/db";
import { signalFacts, sourceColor } from "./trend-sources";

function relevanceTone(score: number) {
  return score >= 70 ? "text-primary border-primary/60" : score >= 40 ? "text-destructive border-destructive/60" : "text-muted-foreground border-border";
}

interface SignalCardProps {
  sig: TrendSignal;
  businessName: string;
  /** Show the date: only useful when scans from several days are mixed in one list. */
  showDate?: boolean;
  selected: boolean;
  onToggleSelect: () => void;
}

export function SignalCard({ sig, businessName, showDate, selected, onToggleSelect }: SignalCardProps) {
  const rel = sig.relevance_score ?? 0;
  // A keyword-style signal (a search-interest reading) has no post to link to: send people to the search instead.
  const href = sig.url ?? `https://www.google.com/search?q=${encodeURIComponent(sig.topic)}`;
  const isKeyword = !sig.url;
  const facts = signalFacts(sig);

  return (
    <div className={clsx("card relative flex flex-col p-4", selected && "ring-2 ring-primary/70")}>
      <button
        type="button"
        onClick={onToggleSelect}
        aria-pressed={selected}
        title={selected ? "Remove from selection" : "Select this trend"}
        aria-label={selected ? "Remove from selection" : "Select this trend"}
        className={clsx(
          "absolute right-3 top-3 z-10 flex h-6 w-6 items-center justify-center rounded-full border transition-colors",
          selected ? "border-primary bg-primary text-ctaText" : "border-border bg-fill-tertiary text-muted-foreground hover:text-foreground",
        )}
      >
        <Check className="h-3.5 w-3.5" />
      </button>

      <div className="mb-3 flex flex-wrap items-center gap-2 pr-8">
        <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: sourceColor(sig.source) }}>
          {sig.source}
        </span>
        {showDate && <span className="text-[11px] text-muted-foreground">{new Date(sig.created_at).toLocaleDateString()}</span>}
        <span
          className={clsx("flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold", relevanceTone(rel))}
          title={`AI relevance score (0-100): how relevant this trend is to ${businessName}`}
        >
          <TrendingUp className="h-3 w-3" /> {rel} relevance
        </span>
      </div>

      <h3 className="mb-2 text-[15px] font-semibold leading-snug text-foreground">{sig.topic}</h3>

      {facts.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {facts.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </div>
      )}

      {sig.relevance_reason && (
        <p className="panel mb-3 !p-2.5 text-xs italic leading-relaxed text-muted-foreground">&ldquo;{sig.relevance_reason}&rdquo;</p>
      )}

      <div className="mt-auto space-y-1.5">
        <a href={href} target="_blank" rel="noopener noreferrer" className="btn-ghost w-full justify-center !py-2 text-xs">
          {isKeyword ? "Search this keyword" : "View source"} <ExternalLink className="h-3 w-3" />
        </a>
        <Link
          href={`/studio?signal=${sig.id}`}
          className="btn-ghost w-full justify-center !py-2 text-xs !text-secondary"
          title="One picture post about this trend, made in AI Studio without a plan"
        >
          <Wand2 className="h-3 w-3" /> Create Post
        </Link>
      </div>
    </div>
  );
}
