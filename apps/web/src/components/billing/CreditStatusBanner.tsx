"use client";

import { creditsText } from "@growth-os/shared";
import Link from "next/link";
import { AlertTriangle, Coins, Lock } from "lucide-react";

interface LowCreditsBannerProps {
  balance: number;
  threshold?: number;
  billingHref?: string;
}

/** Reusable warning banner to place next to any "Generate" button when credits are running low. */
export function LowCreditsBanner({
  balance,
  threshold = 20,
  billingHref = "/settings/billing",
}: LowCreditsBannerProps) {
  if (balance <= 0 || balance > threshold) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-fill-tertiary px-3.5 py-2.5 text-xs text-foreground"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 flex-shrink-0 text-primary" />
        <span>
          <strong>Low credits:</strong> {creditsText(balance)} left in this workspace.
        </span>
      </div>
      <Link
        href={billingHref}
        className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
      >
        View plans
      </Link>
    </div>
  );
}

interface OutOfCreditsStateProps {
  billingHref?: string;
  actionLabel?: string;
}

/** Reusable empty/blocked state when a workspace has 0 credits left. */
export function OutOfCreditsState({
  billingHref = "/settings/billing",
  actionLabel = "Upgrade plan",
}: OutOfCreditsStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 sm:flex-row sm:items-center"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-destructive/20 text-destructive">
          <Lock className="h-4 w-4" />
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">
            Out of credits
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            This workspace has 0 credits remaining. Add credits or upgrade your plan to run new AI jobs.
          </p>
        </div>
      </div>

      <Link
        href={billingHref}
        className="inline-flex min-h-[40px] flex-shrink-0 items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-ctaText hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Coins className="h-3.5 w-3.5" />
        {actionLabel}
      </Link>
    </div>
  );
}

