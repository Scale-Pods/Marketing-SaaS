"use client";

import { Calendar, Coins, RefreshCw } from "lucide-react";
import type {
  CalendarItem,
  Json,
  Strategy,
  StrategySectionKey,
} from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { JobProgress } from "@/components/JobProgress";

export type AllStrategySection = StrategySectionKey | "content_calendar";

export const STRATEGY_SECTIONS: { key: AllStrategySection; label: string }[] = [
  { key: "campaign_planning", label: "Campaign planning" },
  { key: "weekly_content_strategy", label: "Weekly content strategy" },
  { key: "content_pillars", label: "Content pillars" },
  { key: "platform_strategy", label: "Platform strategy" },
  { key: "lead_generation_strategy", label: "Lead generation strategy" },
  { key: "cta_strategy", label: "CTA strategy" },
  { key: "content_calendar", label: "Content calendar" },
];

function formatKeyLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function renderJsonValue(value: Json | undefined, depth = 0): React.ReactNode {
  if (value === null || value === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        No details generated for this section yet.
      </p>
    );
  }

  if (typeof value === "string") {
    const paragraphs = value
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          No details generated for this section yet.
        </p>
      );
    }
    return (
      <div className="space-y-2.5">
        {paragraphs.map((para, i) => (
          <p
            key={i}
            className="whitespace-pre-line text-sm leading-relaxed text-foreground"
          >
            {para}
          </p>
        ))}
      </div>
    );
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return <p className="text-sm text-foreground">{String(value)}</p>;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">No items listed yet.</p>
      );
    }
    return (
      <ul className="space-y-2 pl-4 list-disc text-sm text-foreground">
        {value.map((item, idx) => (
          <li key={idx} className="leading-relaxed">
            {typeof item === "string" || typeof item === "number" ? (
              String(item)
            ) : (
              <div className="mt-1">{renderJsonValue(item, depth + 1)}</div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No details generated for this section yet.
      </p>
    );
  }

  return (
    <div className={depth > 0 ? "space-y-2 border-l-2 border-border pl-3" : "space-y-4"}>
      {entries.map(([k, v]) => (
        <div key={k} className="space-y-1">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {formatKeyLabel(k)}
          </h4>
          {renderJsonValue(v, depth + 1)}
        </div>
      ))}
    </div>
  );
}

function ContentCalendarList({ items }: { items: CalendarItem[] }) {
  if (!items || items.length === 0) {
    return (
      <EmptyState
        icon={<Calendar className="h-5 w-5" />}
        title="No calendar items yet"
        hint="Regenerate this section to populate a content calendar for this strategy."
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {items.map((item, idx) => (
        <div
          key={`${item.title}-${idx}`}
          className="space-y-2 rounded-xl border border-border/70 bg-background p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="blue">{item.platform}</Badge>
              <Badge tone="grey">{item.content_type}</Badge>
              {item.pillar && <Badge tone="green">{item.pillar}</Badge>}
            </div>
            {item.scheduled_date && (
              <span className="text-xs text-muted-foreground">
                {item.scheduled_date}
              </span>
            )}
          </div>
          <p className="text-sm font-semibold text-foreground">{item.title}</p>
          {item.hook && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Hook: {item.hook}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

interface StrategySectionViewerProps {
  strategy: Strategy;
  activeSection: AllStrategySection;
  onSelectSection: (section: AllStrategySection) => void;
  onRegenerateSection: (section: AllStrategySection) => void;
  regeneratingJobId: string | null;
  busy: boolean;
}

export function StrategySectionViewer({
  strategy,
  activeSection,
  onSelectSection,
  onRegenerateSection,
  regeneratingJobId,
  busy,
}: StrategySectionViewerProps) {
  const currentMeta = STRATEGY_SECTIONS.find((s) => s.key === activeSection)!;

  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label="Strategy sections"
      >
        {STRATEGY_SECTIONS.map((sec) => {
          const active = activeSection === sec.key;
          return (
            <button
              key={sec.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectSection(sec.key)}
              className={`min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                active
                  ? "bg-primary text-ctaText"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {sec.label}
            </button>
          );
        })}
      </div>

      {regeneratingJobId && (
        <JobProgress
          jobId={regeneratingJobId}
          label={`Regenerating ${currentMeta.label}`}
          onRetry={() => onRegenerateSection(activeSection)}
        />
      )}

      <Card className="space-y-4 p-5" role="tabpanel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
          <h3 className="text-base font-semibold text-foreground">
            {currentMeta.label}
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
              <Coins className="h-3 w-3" />
              About 2 credits
            </span>
            <Button
              variant="ghost"
              onClick={() => onRegenerateSection(activeSection)}
              disabled={busy}
              className="min-h-[40px]"
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Regenerate this section
            </Button>
          </div>
        </div>

        {activeSection === "content_calendar" ? (
          <ContentCalendarList items={strategy.content_calendar ?? []} />
        ) : (
          renderJsonValue(strategy.sections?.[activeSection])
        )}
      </Card>
    </div>
  );
}

