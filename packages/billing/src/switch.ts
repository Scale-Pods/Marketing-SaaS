import type { CreateSubscriptionInput, ProviderSubscription } from "./razorpay";

/** Razorpay can change a subscription in place only when a card pays for it. Unknown counts as not a card. */
export function planChangeMethod(paymentMethod: string | null): "update" | "switch" {
  return paymentMethod?.toLowerCase() === "card" ? "update" : "switch";
}

export interface SwitchDeps {
  gateway: {
    createSubscription(input: CreateSubscriptionInput): Promise<{ providerSubscriptionId: string; shortUrl: string | null }>;
    cancelSubscription(id: string, opts: { atCycleEnd: boolean }): Promise<void>;
    fetchSubscription(id: string): Promise<ProviderSubscription>;
  };
  markCancelRequested(): Promise<void>;
  /** Writes down the chosen next subscription; null forgets it. */
  recordNext(providerSubscriptionId: string | null): Promise<void>;
}

export interface SwitchInput {
  currentSubscriptionId: string;
  /** The present plan is already set to end with its period. */
  cancelAlreadyRequested: boolean;
  /** A next plan chosen earlier, which this choice replaces. */
  previousNextId: string | null;
  create: CreateSubscriptionInput & { startAt: number };
}

const DEAD = ["cancelled", "completed", "expired"];

/** Stop a subscription for good. One that is already over counts as stopped. */
export async function cancelIfLive(gateway: SwitchDeps["gateway"], id: string): Promise<void> {
  try {
    await gateway.cancelSubscription(id, { atCycleEnd: false });
  } catch (e) {
    const state = await gateway.fetchSubscription(id);
    if (!DEAD.includes(state.status)) throw e;
  }
}

/**
 * Change plan for someone who does not pay by card: a second subscription that starts when the present one ends.
 *
 * The order is what keeps anyone from being charged twice. The new subscription cannot take money until the person
 * approves it, and its id is handed back (so it can be approved) only after the present one is set to end. If that
 * fails, or it cannot be written down, the new one is thrown away. Giving up half way can end a plan early at the
 * period's end; it can never bill two.
 */
export async function switchAtPeriodEnd(deps: SwitchDeps, input: SwitchInput): Promise<{ nextSubscriptionId: string }> {
  if (input.previousNextId) {
    await cancelIfLive(deps.gateway, input.previousNextId);
    await deps.recordNext(null);
  }
  const next = (await deps.gateway.createSubscription(input.create)).providerSubscriptionId;
  try {
    if (!input.cancelAlreadyRequested) {
      await deps.gateway.cancelSubscription(input.currentSubscriptionId, { atCycleEnd: true });
      await deps.markCancelRequested();
    }
    await deps.recordNext(next);
  } catch (e) {
    await cancelIfLive(deps.gateway, next);
    throw e;
  }
  return { nextSubscriptionId: next };
}
