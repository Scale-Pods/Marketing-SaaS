"use client";

import { useState, useTransition } from "react";
import { Check, ExternalLink, Users, X } from "lucide-react";
import type { CompetitorCandidate } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import {
  acceptCompetitorCandidateAction,
  rejectCompetitorCandidateAction,
} from "@/app/research/actions";

interface CompetitorSuggestionsProps {
  candidates: CompetitorCandidate[];
  onUpdated: () => void;
}

const STATUS_TONE: Record<CompetitorCandidate["status"], BadgeTone> = {
  suggested: "blue",
  accepted: "green",
  rejected: "grey",
};

export function CompetitorSuggestions({
  candidates,
  onUpdated,
}: CompetitorSuggestionsProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);

  function handleDecision(candidate: CompetitorCandidate, accept: boolean) {
    setBusyId(candidate.id);
    startTransition(async () => {
      const res = accept
        ? await acceptCompetitorCandidateAction({ candidateId: candidate.id })
        : await rejectCompetitorCandidateAction({ candidateId: candidate.id });

      setBusyId(null);
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(
        accept
          ? `Added ${candidate.name} to competitors`
          : `Dismissed ${candidate.name}`,
        "success",
      );
      onUpdated();
    });
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-base font-semibold text-foreground">
          Competitor suggestions ({candidates.length})
        </h2>
        <p className="text-xs text-muted-foreground">
          Competitors discovered during research. Accept to track them or reject to dismiss.
        </p>
      </div>

      {candidates.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="No competitor suggestions yet"
          hint="Suggestions appear here when brand research or strategy generation finds relevant competitors."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {candidates.map((c) => {
            const isRowBusy = isPending && busyId === c.id;
            return (
              <Card key={c.id} className="flex flex-col justify-between gap-3 p-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {c.name}
                    </span>
                    <Badge tone={STATUS_TONE[c.status]} className="capitalize">
                      {c.status}
                    </Badge>
                  </div>

                  {c.website_url && (
                    <a
                      href={c.website_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                    >
                      <span className="truncate max-w-[260px]">{c.website_url}</span>
                      <ExternalLink className="h-3 w-3 flex-shrink-0" />
                    </a>
                  )}

                  {c.reason && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {c.reason}
                    </p>
                  )}

                  {c.evidence_url && (
                    <a
                      href={c.evidence_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground underline"
                    >
                      View evidence
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {c.status === "suggested" && (
                  <div className="flex flex-wrap gap-2 border-t border-border/50 pt-3">
                    <Button
                      onClick={() => handleDecision(c, true)}
                      loading={isRowBusy}
                      disabled={isPending}
                      className="min-h-[40px] flex-1"
                    >
                      <Check className="mr-1.5 h-4 w-4" />
                      Accept
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => handleDecision(c, false)}
                      disabled={isPending}
                      className="min-h-[40px] flex-1"
                    >
                      <X className="mr-1.5 h-4 w-4" />
                      Reject
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

