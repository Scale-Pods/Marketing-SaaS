"use client";

import { otherMoney } from "@growth-os/shared";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { formatMoney, type PlanView } from "@/components/billing/plan-view";

export function PublicPricingView({ plans }: { plans: PlanView[] }) {
  const [yearly, setYearly] = useState(false);

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-14 sm:px-6 lg:px-8">
      <div className="space-y-4 text-center">
        <Badge tone="blue">Simple, credit-based plans</Badge>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-5xl">
          Pricing built for{" "}
          <span className="accent-serif text-primary">growing teams</span>
        </h1>
        <p className="mx-auto max-w-2xl text-sm text-muted-foreground sm:text-base">
          Every AI step shows its credit cost before you run it. Pick a monthly or yearly plan below.
        </p>

        <div className="flex justify-center pt-2">
          <div
            className="inline-flex items-center gap-1 panel !p-1"
            role="group"
            aria-label="Billing interval"
          >
            <button
              type="button"
              aria-pressed={!yearly}
              onClick={() => setYearly(false)}
              className={`min-h-[38px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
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
              className={`min-h-[38px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
                yearly
                  ? "bg-primary text-ctaText"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Yearly (2 months free)
            </button>
          </div>
        </div>
      </div>

      {plans.length === 0 && (
        <p className="text-center text-sm text-muted-foreground">Pricing is being updated. Please check back shortly.</p>
      )}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {plans.map((plan) => {
          const price = yearly ? plan.yearlyPriceMinor / 12 : plan.monthlyPriceMinor;
          const recommended = plan.id === "pro";
          return (
            <Card
              key={plan.id}
              className={`flex flex-col justify-between gap-6 p-6 ${
                recommended ? "ring-1 ring-primary/60" : ""
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-foreground">
                    {plan.name}
                  </h2>
                  {recommended && (
                    <Badge tone="green">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      Popular
                    </Badge>
                  )}
                </div>

                <p className="text-xs text-muted-foreground">{plan.tagline}</p>

                <div>
                  <span className="text-3xl font-semibold text-foreground">
                    {formatMoney(price, plan.currency)}
                    <span className="ml-2 text-xs font-medium text-muted-foreground">{otherMoney(price, plan.currency)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    / month{yearly ? " (billed yearly)" : ""}
                  </span>
                  <p className="mt-1 text-xs font-semibold text-primary">
                    {plan.monthlyCredits === null ? "Unlimited" : plan.monthlyCredits.toLocaleString()} AI credits / month
                  </p>
                </div>

                <ul className="space-y-2.5 pt-4">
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

              <Link
                href="/signup"
                className={`inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-opacity ${
                  recommended
                    ? "bg-primary text-ctaText hover:opacity-90"
                    : "panel text-foreground hover:bg-fill-secondary"
                }`}
              >
                <span>Get started</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
