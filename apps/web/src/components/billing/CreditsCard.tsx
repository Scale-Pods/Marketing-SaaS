"use client";

import { creditsText } from "@growth-os/shared";
import { Coins, Receipt } from "lucide-react";
import type { CreditLedgerEntry } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { LocalTime } from "@/components/ui/LocalTime";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { LowCreditsBanner, OutOfCreditsState } from "./CreditStatusBanner";

interface CreditsCardProps {
  balance: number;
  entries: CreditLedgerEntry[];
}

const KIND_LABEL: Record<
  CreditLedgerEntry["kind"],
  { label: string; tone: BadgeTone }
> = {
  grant: { label: "Plan grant", tone: "green" },
  reserve: { label: "Job usage", tone: "blue" },
  release: { label: "Refunded", tone: "green" },
  adjust: { label: "Adjustment", tone: "grey" },
  expire: { label: "Expired", tone: "orange" },
};

export function CreditsCard({ balance, entries }: CreditsCardProps) {
  // Compute running balance after each entry in reverse chronological order.
  let running = balance;
  const rows = entries.map((entry) => {
    const balanceAfter = running;
    running = running - entry.amount;
    return { entry, balanceAfter };
  });

  return (
    <section className="space-y-4">
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
              <Coins className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                Available workspace credits
              </p>
              <p className="text-2xl font-extrabold text-foreground">
                {creditsText(balance)}
              </p>
            </div>
          </div>
        </div>

        {balance <= 0 ? (
          <OutOfCreditsState />
        ) : (
          <LowCreditsBanner balance={balance} />
        )}
      </Card>

      <Card className="space-y-3 p-5">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Recent credit movements
          </h2>
          <p className="text-xs text-muted-foreground">
            Grants, job reservations, refunds, and adjustments for this workspace.
          </p>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={<Receipt className="h-5 w-5" />}
            title="No credit activity yet"
            hint="Credit grants and job usage will appear here once you start running AI tasks."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="border-b border-border/60 text-muted-foreground">
                  <th className="py-2.5 pr-4 font-semibold">Date</th>
                  <th className="py-2.5 pr-4 font-semibold">What for</th>
                  <th className="py-2.5 pr-4 font-semibold text-right">Amount</th>
                  <th className="py-2.5 font-semibold text-right">Balance after</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {rows.map(({ entry, balanceAfter }) => {
                  const meta = KIND_LABEL[entry.kind];
                  const positive = entry.amount >= 0;
                  return (
                    <tr key={entry.id}>
                      <td className="py-3 pr-4 text-muted-foreground whitespace-nowrap">
                        <LocalTime at={entry.created_at} as="MMM d, yyyy · h:mm a" />
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          {entry.ref && (
                            <span className="text-foreground">{entry.ref}</span>
                          )}
                        </div>
                      </td>
                      <td
                        className={`py-3 pr-4 text-right font-mono font-semibold whitespace-nowrap ${
                          positive ? "text-primary" : "text-foreground"
                        }`}
                      >
                        {positive ? `+${entry.amount}` : entry.amount}
                      </td>
                      <td className="py-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                        {balanceAfter.toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}

