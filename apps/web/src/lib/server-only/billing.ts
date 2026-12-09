import "server-only";
import { AppError } from "@growth-os/shared";
import { RazorpayClient, type ApplyOutcome, type BillingStore } from "@growth-os/billing";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

/** The Razorpay client, or a plain-language error when the server has no keys yet. */
export function razorpayClient(): RazorpayClient {
  const keyId = process.env.RAZORPAY_KEY_ID ?? "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET ?? "";
  if (!keyId || !keySecret) {
    throw new AppError("PROVIDER_ERROR", "Payments are not set up yet. Please contact support.", 503);
  }
  return new RazorpayClient({ keyId, keySecret });
}

/** Database side of a billing event: service-role calls to the functions that are the only way plan state changes. */
export function supabaseBillingStore(): BillingStore {
  return {
    async applyEvent({ orgId, provider, event }): Promise<ApplyOutcome> {
      const { data, error } = await createAdminClient().rpc("billing_apply_event", {
        p_org: orgId,
        p_provider: provider,
        p_event_id: event.eventId,
        p_event_type: event.type,
        p_event_at: event.createdAt.toISOString(),
        p_provider_subscription_id: event.providerSubscriptionId ?? undefined,
        p_provider_plan_id: event.providerPlanId ?? undefined,
        p_hint_plan: event.hintPlan ?? undefined,
        p_hint_interval: event.hintInterval ?? undefined,
        p_status: event.status ?? undefined,
        p_period_start: event.periodStart?.toISOString(),
        p_period_end: event.periodEnd?.toISOString(),
        p_invoice: event.invoice
          ? {
              provider_invoice_id: event.invoice.providerInvoiceId,
              provider_payment_id: event.invoice.providerPaymentId,
              amount_minor: event.invoice.amountMinor,
              currency: event.invoice.currency,
              status: event.invoice.status,
              hosted_url: event.invoice.hostedUrl,
            }
          : undefined,
      });
      if (error) throw new Error(`billing event ${event.eventId} was refused: ${error.message}`);
      return data as ApplyOutcome;
    },
    async orgForSubscription(provider, providerSubscriptionId) {
      if (provider !== "razorpay" && provider !== "stripe" && provider !== "manual") return null;
      const { data, error } = await createAdminClient()
        .from("subscriptions")
        .select("org_id")
        .eq("provider", provider)
        .eq("provider_subscription_id", providerSubscriptionId)
        .maybeSingle();
      if (error) throw new Error(`could not look up subscription: ${error.message}`);
      return data?.org_id ?? null;
    },
  };
}
