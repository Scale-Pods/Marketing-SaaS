import { AppError } from "@growth-os/shared";
import type { ParsedBillingEvent } from "./events";

export type ApplyOutcome = "applied" | "stale" | "ignored" | "duplicate";

/** What processing an event needs from the database (the web app implements it with service-role RPC calls). */
export interface BillingStore {
  /** Calls billing_apply_event. Throws when the database refuses (for example an unknown plan). */
  applyEvent(args: { orgId: string; provider: string; event: ParsedBillingEvent }): Promise<ApplyOutcome>;
  /** Which workspace owns this provider subscription? Null when we have never seen it. */
  orgForSubscription(provider: string, providerSubscriptionId: string): Promise<string | null>;
}

export const PROVIDER_RAZORPAY = "razorpay";

/**
 * Apply one verified event. The organisation comes from the notes we set at checkout,
 * or (invoice events) from the subscription we recorded. An event we cannot place is an error, never silently dropped:
 * the provider retries, and the failure is logged with its ids.
 */
export async function processBillingEvent(store: BillingStore, event: ParsedBillingEvent): Promise<ApplyOutcome> {
  let orgId = event.orgId;
  if (!orgId && event.providerSubscriptionId) {
    orgId = await store.orgForSubscription(PROVIDER_RAZORPAY, event.providerSubscriptionId);
  }
  if (!orgId) {
    throw new AppError("NOT_FOUND", `No workspace found for subscription ${event.providerSubscriptionId ?? "(none)"}`, 404);
  }
  return store.applyEvent({ orgId, provider: PROVIDER_RAZORPAY, event });
}
