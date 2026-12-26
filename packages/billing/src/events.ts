import { AppError } from "@growth-os/shared";
import { PRODUCT_NOTE } from "./razorpay";

/** The plan states our database understands (see billing_apply_event). `null` means "does not change the plan". */
export type SubscriptionStatus = "active" | "past_due" | "halted" | "paused" | "cancelled" | "completed";
export type BillingEventType = "activated" | "charged" | "pending" | "halted" | "paused" | "resumed" | "authenticated" | "cancelled" | "completed" | "invoice_paid";

export interface ParsedInvoice {
  providerInvoiceId: string;
  providerPaymentId: string | null;
  amountMinor: number;
  currency: string;
  status: "issued" | "paid" | "failed" | "void";
  hostedUrl: string | null;
}

export interface ParsedBillingEvent {
  eventId: string;
  type: BillingEventType;
  status: SubscriptionStatus | null;
  /** From the notes we set at checkout. Null for invoice events: the organisation is found from the subscription. */
  orgId: string | null;
  providerSubscriptionId: string | null;
  providerPlanId: string | null;
  /** Our own plan/interval notes: only a fallback when the provider plan id is unknown to us. */
  hintPlan: string | null;
  hintInterval: "monthly" | "yearly" | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  createdAt: Date;
  currency: string | null;
  invoice: ParsedInvoice | null;
}

export type ParseResult = { kind: "event"; event: ParsedBillingEvent } | { kind: "ignored"; reason: string };

const STATUS_BY_EVENT: Record<string, { type: BillingEventType; status: SubscriptionStatus | null }> = {
  "subscription.activated": { type: "activated", status: "active" },
  "subscription.charged": { type: "charged", status: "active" },
  "subscription.pending": { type: "pending", status: "past_due" },
  "subscription.halted": { type: "halted", status: "halted" },
  "subscription.paused": { type: "paused", status: "paused" },
  "subscription.resumed": { type: "resumed", status: "active" },
  // only matters for a plan chosen to start later: it says the payment for it was approved
  "subscription.authenticated": { type: "authenticated", status: null },
  "subscription.cancelled": { type: "cancelled", status: "cancelled" },
  "subscription.completed": { type: "completed", status: "completed" },
  "invoice.paid": { type: "invoice_paid", status: null },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);
const date = (sec: unknown): Date | null => {
  const n = int(sec);
  return n === null || n <= 0 ? null : new Date(n * 1000);
};
const entity = (payload: Json, key: string): Json | null => {
  const wrapper = payload[key];
  return isObj(wrapper) && isObj(wrapper.entity) ? wrapper.entity : null;
};

/**
 * Turn a verified Razorpay webhook body into the one shape our database understands.
 * Events we do not act on are "ignored" (acknowledged, never failed). Malformed input is a client error.
 * `eventId` is the X-Razorpay-Event-Id header: without it we cannot be idempotent, so we refuse.
 */
export function parseRazorpayEvent(rawBody: string, eventId: string | null | undefined): ParseResult {
  if (!eventId || eventId.length > 200) throw new AppError("VALIDATION_ERROR", "The webhook has no event id", 400);
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw new AppError("VALIDATION_ERROR", "The webhook body is not valid JSON", 400);
  }
  if (!isObj(body) || typeof body.event !== "string") throw new AppError("VALIDATION_ERROR", "The webhook has no event name", 400);
  const createdAt = date(body.created_at);
  if (!createdAt) throw new AppError("VALIDATION_ERROR", "The webhook has no time", 400);

  const mapped = STATUS_BY_EVENT[body.event];
  if (!mapped) return { kind: "ignored", reason: `event ${body.event} is not used` };
  if (!isObj(body.payload)) throw new AppError("VALIDATION_ERROR", "The webhook has no payload", 400);
  const payload = body.payload;

  const base = { eventId, type: mapped.type, status: mapped.status, createdAt };

  if (mapped.type === "invoice_paid") {
    const inv = entity(payload, "invoice");
    if (!inv) throw new AppError("VALIDATION_ERROR", "The invoice event has no invoice", 400);
    const id = str(inv.id);
    const amount = int(inv.amount);
    const currency = str(inv.currency);
    if (!id || amount === null || amount < 0 || !currency) throw new AppError("VALIDATION_ERROR", "The invoice is incomplete", 400);
    if (!str(inv.subscription_id)) return { kind: "ignored", reason: "the invoice is not for a subscription" };
    return {
      kind: "event",
      event: {
        ...base,
        orgId: null,
        providerSubscriptionId: str(inv.subscription_id),
        providerPlanId: null,
        hintPlan: null,
        hintInterval: null,
        periodStart: date(inv.billing_start),
        periodEnd: date(inv.billing_end),
        currency,
        invoice: { providerInvoiceId: id, providerPaymentId: str(inv.payment_id), amountMinor: amount, currency, status: "paid", hostedUrl: str(inv.short_url) },
      },
    };
  }

  const sub = entity(payload, "subscription");
  if (!sub) throw new AppError("VALIDATION_ERROR", "The subscription event has no subscription", 400);
  const notes = isObj(sub.notes) ? sub.notes : {};
  const orgId = str(notes.org_id);
  if (notes.product !== PRODUCT_NOTE || !orgId || !UUID.test(orgId)) return { kind: "ignored", reason: "subscription does not belong to a workspace of ours" };
  const subscriptionId = str(sub.id);
  if (!subscriptionId) throw new AppError("VALIDATION_ERROR", "The subscription has no id", 400);

  let invoice: ParsedInvoice | null = null;
  let currency: string | null = null;
  if (mapped.type === "charged") {
    const pay = entity(payload, "payment");
    if (pay) {
      currency = str(pay.currency);
      const invoiceId = str(pay.invoice_id);
      const amount = int(pay.amount);
      if (invoiceId && amount !== null && amount >= 0 && currency) {
        invoice = { providerInvoiceId: invoiceId, providerPaymentId: str(pay.id), amountMinor: amount, currency, status: pay.status === "captured" ? "paid" : "issued", hostedUrl: null };
      }
    }
  }

  const interval = str(notes.interval);
  return {
    kind: "event",
    event: {
      ...base,
      orgId: orgId.toLowerCase(),
      providerSubscriptionId: subscriptionId,
      providerPlanId: str(sub.plan_id),
      hintPlan: str(notes.plan_id),
      hintInterval: interval === "monthly" || interval === "yearly" ? interval : null,
      periodStart: date(sub.current_start),
      periodEnd: date(sub.current_end),
      currency,
      invoice,
    },
  };
}
