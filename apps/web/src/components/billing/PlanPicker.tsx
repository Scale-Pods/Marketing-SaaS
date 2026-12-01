"use client";

import { useState } from "react";
import { Check, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { PLACEHOLDER_PLANS } from "./plans-placeholder";

export function PlanPicker() {
  const { notify } = useToast();
  const [yearly, setYearly] = useState(false);

  function handleUpgrade() {
    // TODO(claude): wire to Razorpay checkout
    notify("Billing is not connected yet", "error");
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Choose a plan
          </h2>
          <p className="text-xs text-muted-foreground">
            Preview tiers (placeholder pricing, not final).
          </p>
        </div>

        <div
          className="inline-flex items-center gap-1 rounded-xl border border-border bg-card p-1"
          role="group"
          aria-label="Billing interval"
        >
          <button
            type="button"
            aria-pressed={!yearly}
            onClick={() => setYearly(false)}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              !yearly
                ? "bg-primary text-ctaText"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            aria-pressed={yearly}
            onClick={() => setYearly(true)}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              yearly
                ? "bg-primary text-ctaText"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Yearly (save 20%)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {PLACEHOLDER_PLANS.map((plan) => {
          const price = yearly ? plan.yearlyPriceInr : plan.monthlyPriceInr;
          return (
            <Card
              key={plan.id}
              className={`flex flex-col justify-between gap-5 p-5 ${
                plan.recommended ? "border-primary ring-1 ring-primary/30" : ""
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-foreground">
                    {plan.name}
                  </h3>
                  {plan.recommended && (
                    <Badge tone="green">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      Popular
                    </Badge>
                  )}
                </div>

                <p className="text-xs text-muted-foreground">{plan.tagline}</p>

                <div className="pt-1">
                  <span className="text-2xl font-extrabold text-foreground">
                    &#8377;{price.toLocaleString()}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    / month{yearly ? " (billed yearly)" : ""}
                  </span>
                  <p className="mt-1 text-xs font-medium text-primary">
                    {plan.monthlyCredits.toLocaleString()} credits / month
                  </p>
                </div>

                <ul className="space-y-2 border-t border-border/50 pt-3">
                  {plan.features.map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2 text-xs text-foreground"
                    >
                      <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Button
                onClick={handleUpgrade}
                variant={plan.recommended ? "primary" : "ghost"}
                className="min-h-[40px] w-full"
              >
                Upgrade to {plan.name}
              </Button>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

