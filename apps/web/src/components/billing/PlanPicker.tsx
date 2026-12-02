"use client";

import { useState, useTransition } from "react";
import { format } from "date-fns";
import {
  AlertTriangle,
  Calendar,
  Check,
  CreditCard,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import {
  PLACEHOLDER_PLANS,
  type BillingPlanPlaceholder,
} from "./plans-placeholder";
import { cancelPlan, changePlan, openPaymentPortal } from "./pending-actions";

interface WorkspaceUsageCounts {
  brands: number;
  channels: number;
  seats: number;
}

interface PlanPickerProps {
  currentPlanId?: string;
  renewalDate?: string | null;
  currentUsage?: WorkspaceUsageCounts;
}

export function PlanPicker({
  currentPlanId = "growth-placeholder",
  renewalDate = null,
  currentUsage = { brands: 0, channels: 0, seats: 1 },
}: PlanPickerProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [yearly, setYearly] = useState(false);
  const [targetPlan, setTargetPlan] = useState<BillingPlanPlaceholder | null>(
    null,
  );
  const [cancelOpen, setCancelOpen] = useState(false);

  const currentIdx = PLACEHOLDER_PLANS.findIndex((p) => p.id === currentPlanId);
  const currentPlan =
    PLACEHOLDER_PLANS[currentIdx >= 0 ? currentIdx : 1] ?? PLACEHOLDER_PLANS[0]!;

  function getDowngradeBlockers(plan: BillingPlanPlaceholder): string[] {
    const blockers: string[] = [];
    if (
      plan.limits.brands !== null &&
      currentUsage.brands > plan.limits.brands
    ) {
      const diff = currentUsage.brands - plan.limits.brands;
      blockers.push(
        `Remove ${diff} ${diff === 1 ? "brand" : "brands"} (new limit: ${plan.limits.brands}, currently ${currentUsage.brands})`,
      );
    }
    if (
      plan.limits.channels !== null &&
      currentUsage.channels > plan.limits.channels
    ) {
      const diff = currentUsage.channels - plan.limits.channels;
      blockers.push(
        `Disconnect ${diff} ${diff === 1 ? "channel" : "channels"} (new limit: ${plan.limits.channels}, currently ${currentUsage.channels})`,
      );
    }
    if (plan.limits.seats !== null && currentUsage.seats > plan.limits.seats) {
      const diff = currentUsage.seats - plan.limits.seats;
      blockers.push(
        `Remove ${diff} ${diff === 1 ? "teammate" : "teammates"} (new limit: ${plan.limits.seats}, currently ${currentUsage.seats})`,
      );
    }
    return blockers;
  }

  function handleConfirmChange() {
    if (!targetPlan) return;
    startTransition(async () => {
      const res = await changePlan(
        targetPlan.id,
        yearly ? "yearly" : "monthly",
      );
      setTargetPlan(null);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Plan updated", "success");
    });
  }

  function handleConfirmCancel() {
    startTransition(async () => {
      const res = await cancelPlan();
      setCancelOpen(false);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Plan canceled", "success");
    });
  }

  function handlePaymentPortal() {
    startTransition(async () => {
      const res = await openPaymentPortal();
      if (!res.ok) notify(res.error.message, "error");
    });
  }

  const targetIdx = targetPlan
    ? PLACEHOLDER_PLANS.findIndex((p) => p.id === targetPlan.id)
    : -1;
  const isDowngrade = targetIdx >= 0 && targetIdx < currentIdx;
  const downgradeBlockers = targetPlan ? getDowngradeBlockers(targetPlan) : [];

  return (
    <section className="space-y-4">
      <Card className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-foreground">
              Current plan: {currentPlan.name}
            </span>
            <Badge tone="green">Active</Badge>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Calendar className="h-3.5 w-3.5" />
            <span>
              Renewal date:{" "}
              {renewalDate
                ? format(new Date(renewalDate), "MMM d, yyyy")
                : "Not scheduled (billing not connected)"}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={isPending}
            onClick={handlePaymentPortal}
            className="min-h-[40px]"
          >
            <CreditCard className="mr-1.5 h-4 w-4" />
            Payment method
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={isPending}
            onClick={() => setCancelOpen(true)}
            className="min-h-[40px] text-destructive hover:text-destructive"
          >
            Cancel plan
          </Button>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Change plan
          </h2>
          <p className="text-xs text-muted-foreground">
            Preview tiers (placeholder pricing, not final).
          </p>
        </div>

        <div
          className="inline-flex items-center gap-1 rounded-xl border border-glass-border bg-card p-1"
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
        {PLACEHOLDER_PLANS.map((plan, idx) => {
          const price = yearly ? plan.yearlyPriceInr : plan.monthlyPriceInr;
          const isCurrent = plan.id === currentPlan.id;
          const willDowngrade = idx < currentIdx;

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
                  {isCurrent ? (
                    <Badge tone="blue">Current</Badge>
                  ) : plan.recommended ? (
                    <Badge tone="green">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      Popular
                    </Badge>
                  ) : null}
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

                <ul className="space-y-2 border-t border-glass-border pt-3">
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
                onClick={() => setTargetPlan(plan)}
                disabled={isCurrent}
                variant={plan.recommended ? "primary" : "ghost"}
                className="min-h-[40px] w-full"
              >
                {isCurrent
                  ? "Current plan"
                  : willDowngrade
                    ? `Downgrade to ${plan.name}`
                    : `Upgrade to ${plan.name}`}
              </Button>
            </Card>
          );
        })}
      </div>

      <Modal
        open={Boolean(targetPlan)}
        onClose={() => setTargetPlan(null)}
        title={
          targetPlan
            ? `${isDowngrade ? "Downgrade" : "Upgrade"} to ${targetPlan.name}`
            : "Change plan"
        }
        size="md"
      >
        {targetPlan && (
          <div className="space-y-4 text-xs">
            <p className="leading-relaxed text-muted-foreground">
              {isDowngrade
                ? "Downgrading takes effect at the end of your current billing period. Your credits and features remain active until then."
                : "Upgrading takes effect immediately and grants your new monthly credit allowance right away."}
            </p>

            <div className="rounded-xl border border-glass-border bg-panel/60 p-3.5 space-y-1">
              <p className="font-semibold text-foreground">What changes</p>
              <p className="text-muted-foreground">
                Monthly credits: {currentPlan.monthlyCredits.toLocaleString()}{" "}
                &rarr; {targetPlan.monthlyCredits.toLocaleString()}
              </p>
              <p className="text-muted-foreground">
                Price: &#8377;
                {(yearly
                  ? targetPlan.yearlyPriceInr
                  : targetPlan.monthlyPriceInr
                ).toLocaleString()}
                /month
              </p>
            </div>

            {isDowngrade && downgradeBlockers.length > 0 && (
              <div
                role="alert"
                className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-destructive"
              >
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                  Remove these first to fit the {targetPlan.name} plan limits:
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  {downgradeBlockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-glass-border pt-3">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setTargetPlan(null)}
                disabled={isPending}
                className="min-h-[40px]"
              >
                Cancel
              </Button>
              <Button
                type="button"
                loading={isPending}
                disabled={isDowngrade && downgradeBlockers.length > 0}
                onClick={handleConfirmChange}
                className="min-h-[40px]"
              >
                Confirm {isDowngrade ? "downgrade" : "upgrade"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel subscription plan"
        message="Are you sure you want to cancel your plan? You will keep access until the end of your current billing period."
        confirmLabel="Cancel plan"
        destructive
        busy={isPending}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelOpen(false)}
      />
    </section>
  );
}
