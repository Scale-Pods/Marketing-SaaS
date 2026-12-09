import {
  cancelPlanAction,
  changePlanAction,
  startCheckoutAction,
} from "@/app/settings/billing/actions";

export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

/** Credit packs come after launch: the screen says so instead of pretending. */
export async function buyCredits(_packId: string): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Credit packs are not available yet. Your plan's monthly credits renew automatically." } };
}

/** Pay for a plan (first time): returns the payment page to open. */
export async function startCheckout(planId: string, interval: "monthly" | "yearly"): Promise<PendingActionResult<{ url: string }>> {
  return startCheckoutAction({ planId, interval });
}

/** Upgrade now or downgrade at the end of the period. */
export async function changePlan(planId: string, interval: "monthly" | "yearly"): Promise<PendingActionResult<{ message: string }>> {
  return changePlanAction({ planId, interval });
}

export async function cancelPlan(): Promise<PendingActionResult<{ message: string }>> {
  return cancelPlanAction();
}

export async function openPaymentPortal(): Promise<PendingActionResult> {
  return {
    ok: false,
    error: { message: "To change your card or UPI mandate, use the link Razorpay emails you before each renewal, or contact support." },
  };
}
