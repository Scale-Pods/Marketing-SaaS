"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { cancelIfLive, planChangeMethod, switchAtPeriodEnd } from "@growth-os/billing";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { razorpayClient, razorpayKeyId } from "@/lib/server-only/billing";

/**
 * Billing actions only ASK the payment provider for something. None of them changes the plan or grants credits:
 * that happens when the verified webhook arrives (see /api/webhooks/razorpay).
 */

function requireOwner(ctx: OrgContext): void {
  if (ctx.role !== "owner") {
    throw new AppError("FORBIDDEN", "Only the workspace owner can change the plan or payment details.", 403);
  }
}

const LIMIT_LABEL: Record<string, string> = {
  brands: "brand",
  channels: "connected channel",
  seats: "teammate",
  automations: "comment automation switched on",
  watches: "trend watch",
};

const ACTIVE = ["active", "past_due", "halted", "paused"];

/** Razorpay wants a number of billing cycles: ten years either way. */
const totalCount = (interval: "monthly" | "yearly") => (interval === "yearly" ? 10 : 120);

async function recordNext(ctx: OrgContext, next: { id: string; planId: string; interval: "monthly" | "yearly" } | null) {
  const { error } = await createAdminClient().rpc("billing_schedule_change", {
    p_org: ctx.orgId,
    p_provider: "razorpay",
    ...(next ? { p_provider_subscription_id: next.id, p_plan: next.planId, p_interval: next.interval } : {}),
  });
  if (error) {
    ctx.log.error("could not record the next plan", { error: error.message, code: error.code });
    throw new AppError("INTERNAL_ERROR", "Could not save your choice. Please try again.", 500);
  }
}

async function markCancelRequested(ctx: OrgContext) {
  const { error } = await createAdminClient().rpc("billing_mark_cancel_requested", { p_org: ctx.orgId, p_requested: true });
  if (error) ctx.log.error("could not note the cancel request", { error: error.message });
}

async function loadPlan(planId: string) {
  const { data, error } = await createAdminClient().from("plans").select("*").eq("id", planId).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load the plan. Please try again.", 500);
  if (!data) throw new AppError("NOT_FOUND", "That plan does not exist.", 404);
  return data;
}

async function loadSubscription(orgId: string) {
  const { data, error } = await createAdminClient().from("subscriptions").select("*").eq("org_id", orgId).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load your subscription. Please try again.", 500);
  return data;
}

const planInput = z.object({ planId: z.string().min(1).max(40), interval: z.enum(["monthly", "yearly"]) }).strict();

/**
 * Start paying for a plan: create the subscription at the provider and hand back what the payment window needs.
 * Trying again after closing the window reuses the same unpaid subscription, so one person never has two waiting.
 */
export const startCheckoutAction = withOrgAction({ feature: "team", level: "full", input: planInput }, async (ctx, input) => {
  requireOwner(ctx);
  const plan = await loadPlan(input.planId);
  const providerPlanId = input.interval === "yearly" ? plan.provider_plan_yearly : plan.provider_plan_monthly;
  if (!plan.purchasable || !providerPlanId) {
    throw new AppError("VALIDATION_ERROR", "That plan cannot be bought online yet.", 400);
  }
  const existing = await loadSubscription(ctx.orgId);
  if (existing && ACTIVE.includes(existing.status)) {
    throw new AppError("VALIDATION_ERROR", "You already have a plan. Use Change plan instead.", 400);
  }

  const razorpay = razorpayClient();
  if (existing?.next_provider_subscription_id) await cancelIfLive(razorpay, existing.next_provider_subscription_id);
  if (existing?.status === "created" && existing.provider_subscription_id) {
    const waiting = await razorpay.fetchSubscription(existing.provider_subscription_id);
    if (waiting.status === "created" && existing.plan_id === plan.id && existing.billing_interval === input.interval) {
      return { subscriptionId: existing.provider_subscription_id, keyId: razorpayKeyId(), url: null as string | null };
    }
    await cancelIfLive(razorpay, existing.provider_subscription_id);
  }

  const created = await razorpay.createSubscription({
    providerPlanId,
    orgId: ctx.orgId,
    planId: plan.id,
    interval: input.interval,
    totalCount: totalCount(input.interval),
  });

  const { error } = await createAdminClient().rpc("billing_start_checkout", {
    p_org: ctx.orgId,
    p_provider: "razorpay",
    p_provider_subscription_id: created.providerSubscriptionId,
    p_plan: plan.id,
    p_interval: input.interval,
  });
  if (error) {
    ctx.log.error("could not record checkout", { error: error.message, code: error.code });
    throw new AppError("INTERNAL_ERROR", "Could not start the payment. Nothing was charged. Please try again.", 500);
  }
  ctx.log.info("checkout started", { plan_id: plan.id, interval: input.interval });
  revalidatePath("/settings/billing");
  return { subscriptionId: created.providerSubscriptionId, keyId: razorpayKeyId(), url: created.shortUrl };
});

/**
 * Change plan. A card subscription is changed in place: an upgrade now (prorated by the provider), a downgrade at the
 * end of the period. Razorpay cannot change one paid by UPI or bank mandate, so a second subscription is made that
 * starts when this one ends, and the person approves it in the payment window.
 * A downgrade is refused until usage fits the lower plan, with the exact list of what to remove.
 */
export const changePlanAction = withOrgAction({ feature: "team", level: "full", input: planInput }, async (ctx, input) => {
  requireOwner(ctx);
  const target = await loadPlan(input.planId);
  const sub = await loadSubscription(ctx.orgId);
  if (!sub || !sub.provider_subscription_id || !ACTIVE.includes(sub.status)) {
    throw new AppError("VALIDATION_ERROR", "You do not have an active plan yet. Choose a plan to subscribe.", 400);
  }
  if (sub.status === "paused") {
    throw new AppError("VALIDATION_ERROR", "Your payments are paused. Resume them in your payment app, or cancel the plan, before changing it.", 400);
  }
  if (sub.status !== "active") {
    throw new AppError("VALIDATION_ERROR", "Your last payment did not go through. Fix that before changing the plan.", 400);
  }
  const providerPlanId = input.interval === "yearly" ? target.provider_plan_yearly : target.provider_plan_monthly;
  if (!target.purchasable || !providerPlanId) throw new AppError("VALIDATION_ERROR", "That plan cannot be bought online yet.", 400);
  // a plan that is set to end can be chosen again: that is how to keep it going
  if (!sub.cancel_requested && sub.plan_id === target.id && sub.billing_interval === input.interval) {
    throw new AppError("VALIDATION_ERROR", "You are already on that plan.", 400);
  }
  const current = await loadPlan(sub.plan_id);
  const downgrade = target.sort_order < current.sort_order;

  if (downgrade) {
    const { data: blockers, error } = await ctx.supabase.rpc("billing_downgrade_blockers", { p_org: ctx.orgId, p_plan: target.id });
    if (error) throw new AppError("INTERNAL_ERROR", "Could not check your usage. Please try again.", 500);
    if (blockers && blockers.length > 0) {
      const list = blockers
        .map((b) => `remove ${b.over_by} ${LIMIT_LABEL[b.limit_key] ?? b.limit_key}${b.over_by === 1 ? "" : "s"} (${target.name} allows ${b.plan_limit}, you have ${b.used_count})`)
        .join("; ");
      throw new AppError("PLAN_LIMIT_EXCEEDED", `To move to ${target.name} you first need to ${list}.`, 409);
    }
  }

  const razorpay = razorpayClient();
  const live = await razorpay.fetchSubscription(sub.provider_subscription_id);

  if (planChangeMethod(live.paymentMethod) === "update" && !sub.cancel_requested) {
    await razorpay.changePlan(sub.provider_subscription_id, { providerPlanId, atCycleEnd: downgrade });
    ctx.log.info("plan change requested", { from: sub.plan_id, to: target.id, at_cycle_end: downgrade });
    revalidatePath("/settings/billing");
    return {
      message: downgrade
        ? `You will move to ${target.name} at the end of this billing period.`
        : `Upgrade requested. ${target.name} starts as soon as the payment is confirmed.`,
      approve: null as { subscriptionId: string; keyId: string } | null,
    };
  }

  const periodEnd = live.currentEnd ?? (sub.current_period_end ? new Date(sub.current_period_end) : null);
  if (!periodEnd || periodEnd.getTime() <= Date.now()) {
    throw new AppError("VALIDATION_ERROR", "Your current period is just ending. Please try again in an hour.", 400);
  }
  const { nextSubscriptionId } = await switchAtPeriodEnd(
    {
      gateway: razorpay,
      markCancelRequested: () => markCancelRequested(ctx),
      recordNext: (id) => recordNext(ctx, id ? { id, planId: target.id, interval: input.interval } : null),
    },
    {
      currentSubscriptionId: sub.provider_subscription_id,
      cancelAlreadyRequested: sub.cancel_requested,
      previousNextId: sub.next_provider_subscription_id,
      create: {
        providerPlanId,
        orgId: ctx.orgId,
        planId: target.id,
        interval: input.interval,
        totalCount: totalCount(input.interval),
        startAt: Math.floor(periodEnd.getTime() / 1000),
      },
    },
  );
  ctx.log.info("plan change set for the end of the period", { from: sub.plan_id, to: target.id });
  revalidatePath("/settings/billing");
  return {
    message: `Approve the payment for ${target.name}. It starts when your current period ends.`,
    approve: { subscriptionId: nextSubscriptionId, keyId: razorpayKeyId() } as { subscriptionId: string; keyId: string } | null,
  };
});

/** Reopen the payment window for a chosen next plan that was never approved. */
export const approveChangeAction = withOrgAction({ feature: "team", level: "full" }, async (ctx) => {
  requireOwner(ctx);
  const sub = await loadSubscription(ctx.orgId);
  if (!sub?.next_provider_subscription_id || sub.next_confirmed) {
    throw new AppError("VALIDATION_ERROR", "There is nothing waiting for your approval.", 400);
  }
  return { subscriptionId: sub.next_provider_subscription_id, keyId: razorpayKeyId() };
});

/** After the payment window: ask the provider itself whether the next plan was approved. The browser's word is not used. */
export const confirmChangeAction = withOrgAction({ feature: "team", level: "full" }, async (ctx) => {
  requireOwner(ctx);
  const sub = await loadSubscription(ctx.orgId);
  if (!sub?.next_provider_subscription_id) return { confirmed: false };
  const next = await razorpayClient().fetchSubscription(sub.next_provider_subscription_id);
  if (next.status !== "authenticated" && next.status !== "active") return { confirmed: false };
  const { error } = await createAdminClient().rpc("billing_confirm_change", { p_org: ctx.orgId, p_provider_subscription_id: sub.next_provider_subscription_id });
  if (error) {
    ctx.log.error("could not confirm the next plan", { error: error.message });
    throw new AppError("INTERNAL_ERROR", "Your payment was approved but could not be saved yet. Reload this page in a minute.", 500);
  }
  revalidatePath("/settings/billing");
  return { confirmed: true };
});

/** Cancel at the end of the paid period, and drop any plan chosen to follow. The provider's event ends access. */
export const cancelPlanAction = withOrgAction({ feature: "team", level: "full" }, async (ctx) => {
  requireOwner(ctx);
  const sub = await loadSubscription(ctx.orgId);
  const stillCharging = sub && (sub.status === "active" || sub.status === "paused") && !sub.cancel_requested;
  if (!sub || !sub.provider_subscription_id || (!stillCharging && !sub.next_provider_subscription_id)) {
    throw new AppError("VALIDATION_ERROR", "There is no active plan to cancel.", 400);
  }
  const razorpay = razorpayClient();
  if (sub.next_provider_subscription_id) {
    await cancelIfLive(razorpay, sub.next_provider_subscription_id);
    await recordNext(ctx, null);
  }
  if (stillCharging) {
    // a paused plan whose paid time is over has no period left to wait for
    const over = sub.status === "paused" && (!sub.current_period_end || Date.parse(sub.current_period_end) <= Date.now());
    await razorpay.cancelSubscription(sub.provider_subscription_id, { atCycleEnd: !over });
    await markCancelRequested(ctx);
  }
  ctx.log.info("cancel requested");
  revalidatePath("/settings/billing");
  return { message: "Your plan will end at the close of the period you have paid for. You keep access until then." };
});
