"use client";

import { otherMoney } from "@growth-os/shared";
import { useState, useTransition } from "react";
import { Coins, Plus } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import {
  PLACEHOLDER_CREDIT_PACKS,
  type CreditPackPlaceholder,
} from "./plans-placeholder";
import { buyCredits } from "./pending-actions";

export function BuyCreditsSection() {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [selectedPack, setSelectedPack] =
    useState<CreditPackPlaceholder | null>(null);

  function handleConfirmBuy() {
    if (!selectedPack) return;
    startTransition(async () => {
      const res = await buyCredits(selectedPack.id);
      setSelectedPack(null);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Credits added", "success");
    });
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">Buy credits</h2>
        <p className="text-xs text-muted-foreground">
          One-time credit packs (placeholder pricing, not final).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {PLACEHOLDER_CREDIT_PACKS.map((pack) => (
          <Card
            key={pack.id}
            className="flex flex-col justify-between gap-4 p-5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-foreground">{pack.name}</h3>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                  <Coins className="h-3.5 w-3.5" />
                  {pack.credits.toLocaleString()} credits
                </span>
              </div>
              <p className="text-2xl font-extrabold text-foreground">
                &#8377;{pack.priceInr.toLocaleString()}
                <span className="ml-2 text-xs font-medium text-muted-foreground">{otherMoney(pack.priceInr * 100, "INR")}</span>
              </p>
              <p className="text-xs text-muted-foreground">{pack.note}</p>
            </div>

            <Button
              type="button"
              variant="ghost"
              onClick={() => setSelectedPack(pack)}
              className="min-h-[40px] w-full"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Buy {pack.credits.toLocaleString()} credits
            </Button>
          </Card>
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(selectedPack)}
        title="Confirm credit pack purchase"
        message={
          selectedPack
            ? `Buy ${selectedPack.name} (${selectedPack.credits.toLocaleString()} credits) for \u20B9${selectedPack.priceInr.toLocaleString()}?`
            : ""
        }
        costLine={
          selectedPack
            ? `\u20B9${selectedPack.priceInr.toLocaleString()} one-time`
            : undefined
        }
        confirmLabel="Confirm purchase"
        busy={isPending}
        onConfirm={handleConfirmBuy}
        onCancel={() => setSelectedPack(null)}
      />
    </section>
  );
}
