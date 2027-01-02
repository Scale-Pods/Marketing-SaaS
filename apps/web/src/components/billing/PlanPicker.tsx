"use client";

import { otherMoney } from "@growth-os/shared";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { AlertTriangle, Calendar, Check, CreditCard, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { openPaymentWindow } from "@/lib/client/razorpay";
import { approveChange, cancelPlan, changePlan, confirmChange, openPaymentPortal, startCheckout, type PaymentRequest } from "./pending-actions";
import { formatMoney, type PlanView, type SubscriptionView } from "./plan-view";

interface WorkspaceUsageCounts {
  brands: number;
  channels: number;
  seats: number;
}

interface PlanPickerProps {
  /** Every plan, including trial and read-only, so the current one can always be named. */
  allPlans: PlanView[];
  /** The organisation's plan right now (changed only by verified payments). */
  currentPlanId: string;
  trialEndsAt: string | null;
  subscription: SubscriptionView | null;
  currentUsage: WorkspaceUsageCounts;
  canManage: boolean;
}

function statusBadge(
  planId: string,
  trialEndsAt: string | null,
  sub: SubscriptionView | null,
): { tone: BadgeTone; label: string } {
  if (sub?.status === "past_due" || sub?.status === "halted") return { tone: "orange", label: "Payment failed" };
  if (sub?.status === "paused") return { tone: "orange", label: "Payments paused" };
  if (sub?.status === "created") return { tone: "grey", label: "Waiting for payment" };
  if (planId === "free") return { tone: "grey", label: "Read-only" };
  if (planId === "trial") {
    const ended = trialEndsAt ? new Date(trialEndsAt).getTime() < Date.now() : false;
    return { tone: ended ? "orange" : "blue", label: ended ? "Trial ended" : "Trial" };
  }
  if (sub?.nextPlanId) return { tone: "blue", label: "Changing plan" };
  if (sub?.cancelRequested) return { tone: "orange", label: "Ends at period end" };
  return { tone: "green", label: "Active" };
}

export function PlanPicker({ allPlans, currentPlanId, trialEndsAt, subscription, currentUsage, canManage }: PlanPickerProps) {
  const { notify } = useToast();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [yearly, setYearly] = useState(false);
  const [targetPlan, setTargetPlan] = useState<PlanView | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  const plans = allPlans.filter((p) => p.purchasable);
  const currentPlan = allPlans.find((p) => p.id === currentPlanId);
  const hasPlan = subscription !== null && ["active", "past_due", "halted", "paused"].includes(subscription.status);
  const waiting = subscription?.status === "created";
  const nextPlan = allPlans.find((p) => p.id === subscription?.nextPlanId);
  // a chosen next plan can be dropped even though the present one is already set to end
  const canCancel = Boolean(nextPlan) || ((subscription?.status === "active" || subscription?.status === "paused") && !subscription.cancelRequested);

  // After paying, the plan changes when the payment is confirmed (a few seconds): check again until it does.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [waiting, router]);

  const badge = statusBadge(currentPlanId, trialEndsAt, subscription);
  const currentSort = currentPlan?.sortOrder ?? 0;

  function blockersFor(plan: PlanView): string[] {
    const out: string[] = [];
    const rows: Array<[string, number | null, number, string]> = [
      ["brand", plan.limits.brands, currentUsage.brands, "Remove"],
      ["channel", plan.limits.channels, currentUsage.channels, "Disconnect"],
      ["teammate", plan.limits.seats, currentUsage.seats, "Remove"],
    ];
    for (const [noun, limit, used, verb] of rows) {
      if (limit !== null && used > limit) {
        const diff = used - limit;
        out.push(`${verb} ${diff} ${noun}${diff === 1 ? "" : "s"} (new limit: ${limit}, currently ${used})`);
      }
    }
    return out;
  }

  function canBuy(plan: PlanView) {
    return yearly ? plan.canBuyYearly : plan.canBuyMonthly;
  }

  /** Open the payment window. `after` runs when the person has paid; the plan still waits for Razorpay's word. */
  async function pay(request: PaymentRequest, description: string, after: () => Promise<void>, fallbackUrl?: string | null) {
    const opened = await openPaymentWindow({
      keyId: request.keyId,
      subscriptionId: request.subscriptionId,
      description,
      onPaid: () => void after(),
      onClosed: () => router.refresh(),
    });
    if (opened) return;
    if (fallbackUrl) window.location.assign(fallbackUrl);
    else notify("The payment window could not load. Check that nothing is blocking Razorpay, then try again.", "error");
  }

  async function afterApproval() {
    const res = await confirmChange();
    if (!res.ok) notify(res.error.message, "error");
    else if (res.data.confirmed) notify("Approved. The new plan starts when your current period ends.", "success");
    router.refresh();
  }

  function handleApprove() {
    startTransition(async () => {
      const res = await approveChange();
      if (!res.ok) notify(res.error.message, "error");
      else await pay(res.data, nextPlan?.name ?? "New plan", afterApproval);
    });
  }

  function handleConfirm() {
    if (!targetPlan) return;
    const interval = yearly ? "yearly" : "monthly";
    startTransition(async () => {
      if (!hasPlan) {
        const res = await startCheckout(targetPlan.id, interval);
        if (!res.ok) {
          setTargetPlan(null);
          notify(res.error.message, "error");
          return;
        }
        const name = targetPlan.name;
        setTargetPlan(null);
        router.refresh();
        // Paying here proves nothing by itself: the screen waits for Razorpay to tell the server.
        await pay(res.data, name, async () => {
          notify("Payment received. Your plan starts as soon as it is confirmed.", "success");
          router.refresh();
        }, res.data.url);
        return;
      }
      const name = targetPlan.name;
      const res = await changePlan(targetPlan.id, interval);
      setTargetPlan(null);
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify(res.data.message, "success");
        router.refresh();
        if (res.data.approve) await pay(res.data.approve, name, afterApproval);
      }
    });
  }

  function handleConfirmCancel() {
    startTransition(async () => {
      const res = await cancelPlan();
      setCancelOpen(false);
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify(res.data.message, "success");
        router.refresh();
      }
    });
  }

  function handlePaymentPortal() {
    startTransition(async () => {
      const res = await openPaymentPortal();
      if (!res.ok) notify(res.error.message, "error");
    });
  }

  const isDowngrade = targetPlan ? targetPlan.sortOrder < currentSort && hasPlan : false;
  const blockers = targetPlan && isDowngrade ? blockersFor(targetPlan) : [];
  const targetPrice = targetPlan ? (yearly ? targetPlan.yearlyPriceMinor / 12 : targetPlan.monthlyPriceMinor) : 0;

  return (
    <section className="space-y-4">
      {(subscription?.status === "past_due" || subscription?.status === "halted") && (
        <div role="alert" className="flex items-start gap-2 panel !bg-destructive/10 p-3.5 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <p>
            <strong>Your last payment failed.</strong> AI generation is paused
            {subscription.graceEndsAt ? ` and your workspace becomes read-only on ${format(new Date(subscription.graceEndsAt), "MMM d, yyyy")}` : ""}.
            Nothing is deleted. Update your payment method to resume.
          </p>
        </div>
      )}
      {subscription?.status === "paused" && (
        <div role="alert" className="flex items-start gap-2 panel p-3.5 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <p>
            <strong>Your payments are paused.</strong> Your plan lasts
            {subscription.graceEndsAt ? ` until ${format(new Date(subscription.graceEndsAt), "MMM d, yyyy")}` : " until the paid period ends"}, then the
            workspace becomes read-only. Resume autopay in your payment app to keep it, or cancel the plan. Nothing is deleted.
          </p>
        </div>
      )}
      {nextPlan && subscription && hasPlan && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 panel p-3.5 text-xs text-foreground">
          <p>
            {subscription.nextConfirmed ? `${nextPlan.name} starts` : `${nextPlan.name} is waiting for your approval. Your current plan ends`}
            {subscription.periodEnd ? ` on ${format(new Date(subscription.periodEnd), "MMM d, yyyy")}.` : " when this period ends."}
          </p>
          {canManage && !subscription.nextConfirmed && (
            <Button type="button" loading={isPending} onClick={handleApprove} className="min-h-[40px]">
              Approve payment
            </Button>
          )}
        </div>
      )}
      {currentPlanId === "free" && (
        <div role="status" className="flex items-start gap-2 panel p-3.5 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <p>This workspace is read-only. Everything you made is safe. Pick a plan below to create and publish again.</p>
        </div>
      )}

      <Card className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">Current plan: {currentPlan?.name ?? currentPlanId}</span>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Calendar className="h-3.5 w-3.5" />
            <span>
              {waiting
                ? "Waiting for your payment to be confirmed…"
                : subscription?.periodEnd && hasPlan
                  ? `${nextPlan ? "Changes" : subscription.status === "paused" ? "Paid until" : subscription.cancelRequested ? "Access ends" : "Renews"} on ${format(new Date(subscription.periodEnd), "MMM d, yyyy")}`
                  : currentPlanId === "trial" && trialEndsAt
                    ? `Trial ${new Date(trialEndsAt).getTime() < Date.now() ? "ended" : "ends"} on ${format(new Date(trialEndsAt), "MMM d, yyyy")}`
                    : "No renewal scheduled"}
            </span>
          </p>
        </div>

        {canManage && hasPlan && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" disabled={isPending} onClick={handlePaymentPortal} className="min-h-[40px]">
              <CreditCard className="mr-1.5 h-4 w-4" />
              Payment method
            </Button>
            {canCancel && (
              <Button
                type="button"
                variant="ghost"
                disabled={isPending}
                onClick={() => setCancelOpen(true)}
                className="min-h-[40px] text-destructive hover:text-destructive"
              >
                Cancel plan
              </Button>
            )}
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">{hasPlan ? "Change plan" : "Choose a plan"}</h2>
          <p className="text-xs text-muted-foreground">Cancel any time. Your plan runs to the end of the period you have paid for.</p>
        </div>

        <div className="panel inline-flex items-center gap-1 p-1" role="group" aria-label="Billing interval">
          {([false, true] as const).map((isYearly) => (
            <button
              key={String(isYearly)}
              type="button"
              aria-pressed={yearly === isYearly}
              onClick={() => setYearly(isYearly)}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                yearly === isYearly ? "bg-primary text-ctaText" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {isYearly ? "Yearly (2 months free)" : "Monthly"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {plans.map((plan) => {
          const price = yearly ? plan.yearlyPriceMinor / 12 : plan.monthlyPriceMinor;
          const samePlan = plan.id === currentPlanId && (!hasPlan || subscription?.interval === (yearly ? "yearly" : "monthly"));
          // a plan set to end can be chosen again, which is how to keep it
          const ending = hasPlan && Boolean(subscription?.cancelRequested);
          const isCurrent = samePlan && !ending;
          const willDowngrade = hasPlan && plan.sortOrder < currentSort;
          const recommended = plan.id === "pro";
          const buyable = canBuy(plan);
          const label = isCurrent
            ? "Current plan"
            : !buyable
              ? "Not available yet"
              : !hasPlan
                ? `Subscribe to ${plan.name}`
                : samePlan
                  ? `Keep ${plan.name}`
                : willDowngrade
                  ? `Downgrade to ${plan.name}`
                  : `Upgrade to ${plan.name}`;

          return (
            <Card key={plan.id} className={`flex flex-col justify-between gap-5 p-5 ${recommended ? "ring-1 ring-primary/60" : ""}`}>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-foreground">{plan.name}</h3>
                  {isCurrent ? (
                    <Badge tone="blue">Current</Badge>
                  ) : recommended ? (
                    <Badge tone="green">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      Popular
                    </Badge>
                  ) : null}
                </div>

                <p className="text-xs text-muted-foreground">{plan.tagline}</p>

                <div className="pt-1">
                  <span className="text-2xl font-extrabold text-foreground">{formatMoney(price, plan.currency)}</span>
                  <span className="text-xs text-muted-foreground">{otherMoney(price, plan.currency)}</span>
                  <span className="text-xs text-muted-foreground"> / month{yearly ? " (billed yearly)" : ""}</span>
                  <p className="mt-1 text-xs font-medium text-primary">
                    {plan.monthlyCredits === null ? "Unlimited credits" : `${plan.monthlyCredits.toLocaleString()} credits / month`}
                  </p>
                </div>

                <ul className="space-y-2 pt-3">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2 text-xs text-foreground">
                      <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Button
                onClick={() => setTargetPlan(plan)}
                disabled={isCurrent || !buyable || !canManage || isPending}
                variant={recommended ? "primary" : "ghost"}
                className="min-h-[40px] w-full"
              >
                {label}
              </Button>
            </Card>
          );
        })}
      </div>
      {!canManage && <p className="text-xs text-muted-foreground">Only the workspace owner can change the plan.</p>}

      <Modal
        open={Boolean(targetPlan)}
        onClose={() => setTargetPlan(null)}
        title={targetPlan ? (!hasPlan ? `Subscribe to ${targetPlan.name}` : `${isDowngrade ? "Downgrade" : "Upgrade"} to ${targetPlan.name}`) : "Change plan"}
        size="md"
      >
        {targetPlan && (
          <div className="space-y-4 text-xs">
            <p className="leading-relaxed text-muted-foreground">
              {!hasPlan
                ? "Razorpay's secure payment window opens here. Your plan starts only after the payment is confirmed, usually within a few seconds."
                : isDowngrade
                  ? "Downgrading takes effect at the end of your current billing period. Your credits and features remain active until then."
                  : "If you pay by card, upgrading starts as soon as the payment is confirmed and only the difference is charged for the rest of this period."}
            </p>
            {hasPlan && (
              <p className="leading-relaxed text-muted-foreground">
                If you pay by UPI or bank mandate, the new plan starts when this period ends: your current one is set to end then, and you approve a new
                autopay now.
              </p>
            )}

            <div className="panel space-y-1 !p-3.5">
              <p className="font-semibold text-foreground">What changes</p>
              <p className="text-muted-foreground">
                Monthly credits: {currentPlan?.monthlyCredits?.toLocaleString() ?? "—"} &rarr; {targetPlan.monthlyCredits?.toLocaleString() ?? "Unlimited"}
              </p>
              <p className="text-muted-foreground">Price: {formatMoney(targetPrice, targetPlan.currency)} / month{yearly ? ", billed yearly" : ""}</p>
            </div>

            {isDowngrade && blockers.length > 0 && (
              <div role="alert" className="space-y-2 panel !bg-destructive/10 p-3.5 text-destructive">
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                  Remove these first to fit the {targetPlan.name} plan limits:
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  {blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3">
              <Button type="button" variant="ghost" onClick={() => setTargetPlan(null)} disabled={isPending} className="min-h-[40px]">
                Cancel
              </Button>
              <Button type="button" loading={isPending} disabled={isDowngrade && blockers.length > 0} onClick={handleConfirm} className="min-h-[40px]">
                {!hasPlan ? "Continue to payment" : `Confirm ${isDowngrade ? "downgrade" : "upgrade"}`}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel subscription plan"
        message="Are you sure you want to cancel your plan? You will keep access until the end of your current billing period. Nothing is deleted."
        confirmLabel="Cancel plan"
        destructive
        busy={isPending}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelOpen(false)}
      />
    </section>
  );
}
