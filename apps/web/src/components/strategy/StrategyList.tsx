"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Target } from "lucide-react";
import type { AiOption } from "@growth-os/shared";
import type { Brand, CompetitorCandidate, Strategy, StrategyScope, TrendSignal } from "@growth-os/db";
import { LocalTime } from "@/components/ui/LocalTime";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { CompetitorSuggestions } from "./CompetitorSuggestions";
import { GenerateStrategyModal } from "./GenerateStrategyModal";
import { STATUS_META } from "./strategy-meta";

interface Props {
  brands: Brand[];
  defaultBrandId: string | null;
  strategies: Strategy[];
  signalsByBrand: Record<string, TrendSignal[]>;
  initialSignalIds: string[];
  initialBrandId: string | null;
  /** The AIs that can write a strategy, with their prices. */
  aiOptions: Record<StrategyScope, AiOption[]>;
  competitorCandidates: CompetitorCandidate[];
  /** Turning on plans that make themselves. */
  repeat: ReactNode;
  /** The plans that did. */
  madeByItself: string[];
}

export function StrategyList({ brands, defaultBrandId, strategies, signalsByBrand, initialSignalIds, initialBrandId, aiOptions, competitorCandidates, repeat, madeByItself }: Props) {
  const router = useRouter();
  const [generating, setGenerating] = useState(initialSignalIds.length > 0);
  const brandId = initialBrandId ?? defaultBrandId ?? brands[0]?.id ?? "";

  if (!brandId) {
    return <EmptyState icon={<Target className="h-5 w-5" />} title="Create a brand first" hint="Strategies belong to a brand. Add a brand, then come back." />;
  }

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <Button onClick={() => setGenerating(true)} className="min-h-[40px]">
          <Target className="mr-1.5 h-4 w-4" /> Generate strategy
        </Button>
      </div>

      {repeat}

      {strategies.length === 0 ? (
        <EmptyState icon={<Target className="h-6 w-6" />} title="No strategies yet" hint="Use Generate strategy to build your first plan. It builds on your Business profile, Intelligence report and any trends you pick." />
      ) : (
        <div className="arrive space-y-2">
          {strategies.map((s, i) => {
            const topics = (s.source_signals_snapshot ?? []).map((t) => t.topic).join(", ");
            return (
              <Link key={s.id} href={`/strategy/${s.id}`} className="card flex items-center gap-4 p-4 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span className="w-8 shrink-0 text-center text-sm font-semibold text-muted-foreground">#{strategies.length - i}</span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">{s.scope}</Badge>
                    {s.platform && <Badge tone="green">{s.platform}</Badge>}
                    {s.content_type && <Badge tone="grey">{s.content_type}</Badge>}
                    <Badge tone={STATUS_META[s.status].tone}>{STATUS_META[s.status].label}</Badge>
                    {madeByItself.includes(s.id) && <Badge tone="grey">Made by itself</Badge>}
                  </div>
                  <div className="truncate text-sm font-medium text-foreground">{topics || "General strategy"}</div>
                  {s.ai_summary && <div className="mt-0.5 truncate text-xs text-muted-foreground">{s.ai_summary}</div>}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground"><LocalTime at={s.created_at} /></span>
              </Link>
            );
          })}
        </div>
      )}

      <CompetitorSuggestions candidates={competitorCandidates} onUpdated={() => router.refresh()} />

      {generating && (
        <GenerateStrategyModal onClose={() => setGenerating(false)} brands={brands} defaultBrandId={brandId} signalsByBrand={signalsByBrand} initialSignalIds={initialSignalIds} aiOptions={aiOptions} />
      )}
    </div>
  );
}
