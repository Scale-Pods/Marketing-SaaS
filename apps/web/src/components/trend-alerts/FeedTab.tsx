"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, Radio, TrendingUp } from "lucide-react";
import type { TrendEvent } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Chip } from "./Chip";
import { formatRelativeTime, webLink } from "./watch-utils";

export interface Coverage {
  source: string;
  title: string;
  url: string | null;
}
export interface FilteredItem extends Coverage {
  id: string;
}

const IMPORTANCE_TONE: Record<TrendEvent["importance"], BadgeTone> = { high: "orange", medium: "blue", low: "grey" };
const SENTIMENT_TONE: Record<TrendEvent["sentiment"], BadgeTone> = { positive: "green", negative: "orange", neutral: "grey", mixed: "blue" };

type View = "all" | "important" | "spikes" | "filtered";

function SourceLine({ item }: { item: Coverage }) {
  const href = webLink(item.url);
  return (
    <li className="flex items-start gap-2 text-xs">
      <Badge tone="grey" className="shrink-0">
        {item.source}
      </Badge>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-primary">
          {item.title}
        </a>
      ) : (
        <span className="text-muted-foreground">{item.title}</span>
      )}
    </li>
  );
}

function EventCard({ event, coverage }: { event: TrendEvent; coverage: Coverage[] }) {
  const [open, setOpen] = useState(false);
  const href = webLink(event.primary_url);
  return (
    <Card className="space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {event.kind === "spike" && (
          <Badge tone="orange">
            <TrendingUp className="h-3 w-3" /> Spike
          </Badge>
        )}
        <Badge tone={IMPORTANCE_TONE[event.importance]}>{event.importance}</Badge>
        <Badge tone={SENTIMENT_TONE[event.sentiment]}>{event.sentiment}</Badge>
        {event.kind === "story" && (
          <Badge tone="grey">
            {event.source_count} {event.source_count === 1 ? "source" : "sources"}
          </Badge>
        )}
        <span className="text-xs text-muted-foreground">{event.relevance_score}% match</span>
        {event.topic && <span className="text-xs text-muted-foreground">· {event.topic}</span>}
        <span className="ml-auto text-xs text-muted-foreground">{formatRelativeTime(event.first_seen_at)}</span>
      </div>
      <h3 className="font-semibold text-foreground">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="hover:text-primary">
            {event.title} <ExternalLink className="-mt-0.5 inline h-3 w-3" />
          </a>
        ) : (
          event.title
        )}
      </h3>
      {(event.why_it_matters || event.summary) && <p className="text-sm text-muted-foreground">{event.why_it_matters || event.summary}</p>}
      {event.sentiment === "mixed" && (event.positive_aspects || event.negative_aspects) && (
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          {event.positive_aspects && (
            <p>
              <span className="font-semibold text-primary">Praised: </span>
              <span className="text-muted-foreground">{event.positive_aspects}</span>
            </p>
          )}
          {event.negative_aspects && (
            <p>
              <span className="font-semibold text-destructive">Criticised: </span>
              <span className="text-muted-foreground">{event.negative_aspects}</span>
            </p>
          )}
        </div>
      )}
      {coverage.length > 0 && (
        <div>
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
            {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            Coverage ({coverage.length})
          </button>
          {open && (
            <ul className="mt-2 space-y-1.5">
              {coverage.map((c, i) => (
                <SourceLine key={i} item={c} />
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

export function FeedTab({ events, coverage, filtered, checking }: { events: TrendEvent[]; coverage: Record<string, Coverage[]>; filtered: FilteredItem[]; checking: boolean }) {
  const [view, setView] = useState<View>("all");
  const [sentiment, setSentiment] = useState<TrendEvent["sentiment"] | "any">("any");

  const shown = events.filter((e) => {
    if (view === "important" && !(e.importance === "high" || e.kind === "spike")) return false;
    if (view === "spikes" && e.kind !== "spike") return false;
    return sentiment === "any" || e.sentiment === sentiment;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={view === "all"} onClick={() => setView("all")}>
          All relevant
        </Chip>
        <Chip active={view === "important"} onClick={() => setView("important")}>
          Important
        </Chip>
        <Chip active={view === "spikes"} onClick={() => setView("spikes")}>
          Spikes
        </Chip>
        <Chip active={view === "filtered"} onClick={() => setView("filtered")}>
          Filtered out
        </Chip>
        {view !== "filtered" && (
          <label className="ml-1 flex items-center gap-2 text-xs text-muted-foreground">
            Sentiment
            <select value={sentiment} onChange={(e) => setSentiment(e.target.value as TrendEvent["sentiment"] | "any")} className="input !min-h-[36px] !w-auto !py-1 text-xs">
              <option value="any">Any</option>
              <option value="positive">Positive</option>
              <option value="negative">Negative</option>
              <option value="mixed">Mixed</option>
              <option value="neutral">Neutral</option>
            </select>
          </label>
        )}
      </div>

      {view === "filtered" ? (
        filtered.length === 0 ? (
          <EmptyState icon={<Radio className="h-5 w-5" />} title="Nothing filtered out" hint="Items the AI judged off-topic show up here, so you can check its judgment." />
        ) : (
          <Card className="p-4">
            <p className="mb-3 text-xs text-muted-foreground">The AI judged these off-topic or below your strictness, so they made no story. Newest first.</p>
            <ul className="space-y-2">
              {filtered.map((f) => (
                <SourceLine key={f.id} item={f} />
              ))}
            </ul>
          </Card>
        )
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<Radio className="h-5 w-5" />}
          title={checking ? "Checking sources now…" : "Nothing here yet"}
          hint='Relevant stories appear after the next check. Use "Run now" to check straight away.'
        />
      ) : (
        <div className="space-y-3">
          {shown.map((e) => (
            <EventCard key={e.id} event={e} coverage={coverage[e.id] ?? []} />
          ))}
        </div>
      )}
    </div>
  );
}
