import {
  approveChangeAction,
  cancelPlanAction,
  changePlanAction,
  confirmChangeAction,
  startCheckoutAction,
} from "@/app/(app)/settings/billing/actions";

export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

/** Credit packs come after launch: the screen says so instead of pretending. */
export async function buyCredits(_packId: string): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Credit packs are not available yet. Your plan's monthly credits renew automatically." } };
}

/** What the payment window needs. `url` is Razorpay's own page, used only if the window cannot load. */
export interface PaymentRequest {
  subscriptionId: string;
  keyId: string;
}

/** Pay for a plan (first time). */
export async function startCheckout(planId: string, interval: "monthly" | "yearly"): Promise<PendingActionResult<PaymentRequest & { url: string | null }>> {
  return startCheckoutAction({ planId, interval });
}

/** Change plan. `approve` is set when a new payment has to be approved (UPI and bank mandates). */
export async function changePlan(planId: string, interval: "monthly" | "yearly"): Promise<PendingActionResult<{ message: string; approve: PaymentRequest | null }>> {
  return changePlanAction({ planId, interval });
}

export async function approveChange(): Promise<PendingActionResult<PaymentRequest>> {
  return approveChangeAction();
}

export async function confirmChange(): Promise<PendingActionResult<{ confirmed: boolean }>> {
  return confirmChangeAction();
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
