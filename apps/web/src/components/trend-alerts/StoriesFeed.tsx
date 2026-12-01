"use client";

import { ExternalLink, Newspaper, Sparkles } from "lucide-react";
import type { TrendEvent } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatRelativeTime } from "./watch-utils";

interface StoriesFeedProps {
  events: TrendEvent[];
  selectedWatchName?: string;
}

const IMPORTANCE_TONE: Record<TrendEvent["importance"], BadgeTone> = {
  high: "orange",
  medium: "blue",
  low: "grey",
};

const SENTIMENT_TONE: Record<TrendEvent["sentiment"], BadgeTone> = {
  positive: "green",
  negative: "orange",
  neutral: "grey",
  mixed: "blue",
};

export function StoriesFeed({ events, selectedWatchName }: StoriesFeedProps) {
  if (events.length === 0) {
    return (
      <EmptyState
        icon={<Newspaper className="h-5 w-5" />}
        title={
          selectedWatchName
            ? `No stories found yet for "${selectedWatchName}"`
            : "No stories found yet"
        }
        hint="Click Check now on a watch to scan for fresh stories matching your keywords."
      />
    );
  }

  return (
    <div className="space-y-3">
      {events.map((event) => (
        <Card key={event.id} className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={IMPORTANCE_TONE[event.importance]} className="capitalize">
                  {event.importance} importance
                </Badge>
                <Badge tone={SENTIMENT_TONE[event.sentiment]} className="capitalize">
                  {event.sentiment}
                </Badge>
                <Badge tone="grey">{event.relevance_score}% match</Badge>
                {event.is_alert && (
                  <Badge tone="orange">
                    <Sparkles className="mr-1 inline h-3 w-3" />
                    Alert
                  </Badge>
                )}
              </div>

              <h3 className="text-sm font-semibold text-foreground sm:text-base">
                {event.primary_url ? (
                  <a
                    href={event.primary_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                  >
                    <span>{event.title}</span>
                    <ExternalLink className="h-3.5 w-3.5 flex-shrink-0" />
                  </a>
                ) : (
                  event.title
                )}
              </h3>
            </div>
          </div>

          {event.summary && (
            <p className="text-sm leading-relaxed text-muted-foreground">{event.summary}</p>
          )}

          {event.why_it_matters && (
            <p className="rounded-xl border border-border/60 bg-fill-tertiary px-3 py-2 text-xs text-foreground">
              <span className="font-semibold">Why it matters: </span>
              {event.why_it_matters}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                {event.source_count} {event.source_count === 1 ? "source" : "sources"}
              </span>
              {event.topic && <span>Topic: {event.topic}</span>}
              <span>Seen {formatRelativeTime(event.last_seen_at)}</span>
            </div>

            {event.primary_url && (
              <a
                href={event.primary_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1 font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
              >
                Read source
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}

