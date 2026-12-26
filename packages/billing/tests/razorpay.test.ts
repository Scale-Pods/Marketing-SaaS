import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { AppError } from "@growth-os/shared";
import {
  RazorpayClient,
  RAZORPAY_EVENT_MAX_AGE_SECONDS,
  checkEventFreshness,
  parseRazorpayEvent,
  verifyRazorpaySignature,
} from "../src";

const secret = "whsec_test_secret_value";
const ORG = "11111111-1111-4111-8111-111111111111";
const sign = (body: string, s = secret) => createHmac("sha256", s).update(body).digest("hex");

function expectCode(fn: () => void, code: string) {
  try {
    fn();
    assert.fail("expected a typed error");
  } catch (e) {
    assert.ok(e instanceof AppError, "typed error");
    assert.equal(e.code, code);
  }
}

// ---- signature: HMAC-SHA256 of the raw body, constant-time compare ----------------------------------------------
const raw = JSON.stringify({ event: "subscription.activated", created_at: 1_800_000_000 });
assert.doesNotThrow(() => verifyRazorpaySignature({ rawBody: raw, signature: sign(raw), secret }));
expectCode(() => verifyRazorpaySignature({ rawBody: raw, signature: "0".repeat(64), secret }), "UNAUTHORIZED");
expectCode(() => verifyRazorpaySignature({ rawBody: raw, signature: sign(raw, "other"), secret }), "UNAUTHORIZED");
expectCode(() => verifyRazorpaySignature({ rawBody: raw + " ", signature: sign(raw), secret }), "UNAUTHORIZED"); // tampered body
expectCode(() => verifyRazorpaySignature({ rawBody: raw, signature: "not-hex", secret }), "UNAUTHORIZED");
expectCode(() => verifyRazorpaySignature({ rawBody: raw, signature: null, secret }), "UNAUTHORIZED");
expectCode(() => verifyRazorpaySignature({ rawBody: raw, signature: sign(raw), secret: "" }), "INTERNAL_ERROR"); // our fault, never a pass

// ---- freshness: Razorpay retries for about a day, so the window is wide, and the event id makes replays harmless ----
const now = 1_800_000_000;
assert.doesNotThrow(() => checkEventFreshness(now - 60, now));
assert.doesNotThrow(() => checkEventFreshness(now - RAZORPAY_EVENT_MAX_AGE_SECONDS + 5, now));
expectCode(() => checkEventFreshness(now - RAZORPAY_EVENT_MAX_AGE_SECONDS - 5, now), "UNAUTHORIZED");
expectCode(() => checkEventFreshness(now + 301, now), "UNAUTHORIZED");
expectCode(() => checkEventFreshness(Number.NaN, now), "UNAUTHORIZED");

// ---- parsing ---------------------------------------------------------------------------------------------------------
const subEntity = (over: Record<string, unknown> = {}) => ({
  id: "sub_ABC123",
  entity: "subscription",
  plan_id: "plan_PRO_M",
  status: "active",
  current_start: 1_800_000_000,
  current_end: 1_802_592_000,
  notes: { org_id: ORG, plan_id: "pro", product: "growth-os" },
  ...over,
});
const body = (event: string, payload: Record<string, unknown>, created = 1_800_000_100) =>
  JSON.stringify({ entity: "event", event, created_at: created, payload });

function parsed(event: string, payload: Record<string, unknown>, id: string | null = "evt_1") {
  const r = parseRazorpayEvent(body(event, payload), id);
  assert.equal(r.kind, "event", `expected an event for ${event}`);
  if (r.kind !== "event") throw new Error("unreachable");
  return r.event;
}

// activated and charged: active, with the period and the amount paid
let e = parsed("subscription.activated", { subscription: { entity: subEntity() } });
assert.equal(e.type, "activated");
assert.equal(e.status, "active");
assert.equal(e.eventId, "evt_1");
assert.equal(e.orgId, ORG);
assert.equal(e.providerSubscriptionId, "sub_ABC123");
assert.equal(e.providerPlanId, "plan_PRO_M");
assert.equal(e.periodStart?.toISOString(), new Date(1_800_000_000 * 1000).toISOString());
assert.equal(e.periodEnd?.toISOString(), new Date(1_802_592_000 * 1000).toISOString());
assert.equal(e.createdAt.toISOString(), new Date(1_800_000_100 * 1000).toISOString());
assert.equal(e.invoice, null);

e = parsed("subscription.charged", {
  subscription: { entity: subEntity() },
  payment: { entity: { id: "pay_1", amount: 1199900, currency: "INR", status: "captured", invoice_id: "inv_1" } },
});
assert.equal(e.type, "charged");
assert.equal(e.status, "active");
assert.equal(e.currency, "INR");
assert.deepEqual(
  { id: e.invoice?.providerInvoiceId, pay: e.invoice?.providerPaymentId, amount: e.invoice?.amountMinor, status: e.invoice?.status },
  { id: "inv_1", pay: "pay_1", amount: 1199900, status: "paid" },
);

// a failed charge puts the account in the grace period; halted stops it; cancelled and completed end it
assert.equal(parsed("subscription.pending", { subscription: { entity: subEntity({ status: "pending" }) } }).status, "past_due");
assert.equal(parsed("subscription.halted", { subscription: { entity: subEntity({ status: "halted" }) } }).status, "halted");
assert.equal(parsed("subscription.cancelled", { subscription: { entity: subEntity({ status: "cancelled" }) } }).status, "cancelled");
assert.equal(parsed("subscription.completed", { subscription: { entity: subEntity({ status: "completed" }) } }).status, "completed");

// a pause and a resume are told apart from a failed payment; an approval of a future-dated plan changes no status
e = parsed("subscription.paused", { subscription: { entity: subEntity({ status: "paused" }) } });
assert.deepEqual([e.type, e.status], ["paused", "paused"]);
e = parsed("subscription.resumed", { subscription: { entity: subEntity() } });
assert.deepEqual([e.type, e.status], ["resumed", "active"]);
e = parsed("subscription.authenticated", { subscription: { entity: subEntity({ status: "authenticated", current_start: null, current_end: null }) } });
assert.deepEqual([e.type, e.status, e.periodEnd], ["authenticated", null, null]);

// invoice.paid mirrors the invoice; it may arrive without our notes, so the organisation is looked up from the subscription
const inv = parseRazorpayEvent(
  body("invoice.paid", {
    invoice: { entity: { id: "inv_9", subscription_id: "sub_ABC123", amount: 500, currency: "INR", status: "paid", short_url: "https://rzp.io/i/x", billing_start: 1_800_000_000, billing_end: 1_802_592_000 } },
  }),
  "evt_inv",
);
assert.equal(inv.kind, "event");
if (inv.kind === "event") {
  assert.equal(inv.event.type, "invoice_paid");
  assert.equal(inv.event.orgId, null);
  assert.equal(inv.event.status, null, "an invoice never changes the plan");
  assert.equal(inv.event.providerSubscriptionId, "sub_ABC123");
  assert.equal(inv.event.invoice?.hostedUrl, "https://rzp.io/i/x");
}

// events we do not act on are acknowledged, never failed
for (const ev of ["payment.failed", "payment.captured", "order.paid", "refund.created", "subscription.updated"]) {
  const r = parseRazorpayEvent(body(ev, { payment: { entity: { id: "pay_x" } } }), "evt_ignored");
  assert.equal(r.kind, "ignored", ev);
}

// a subscription that is not ours (no org in the notes) is ignored; an org id that is not a UUID is refused as untrustworthy
assert.equal(parseRazorpayEvent(body("subscription.activated", { subscription: { entity: subEntity({ notes: {} }) } }), "e").kind, "ignored");
assert.equal(parseRazorpayEvent(body("subscription.activated", { subscription: { entity: subEntity({ notes: { org_id: "' or 1=1 --" } }) } }), "e").kind, "ignored");

// the Razorpay account is shared with other products: theirs are acknowledged and left alone, even with a workspace id
for (const notes of [{ org_id: ORG }, { org_id: ORG, product: "hr" }, []]) {
  assert.equal(parseRazorpayEvent(body("subscription.charged", { subscription: { entity: subEntity({ notes }) } }), "e").kind, "ignored", JSON.stringify(notes));
}
// an invoice that belongs to no subscription at all is someone else's too
assert.equal(parseRazorpayEvent(body("invoice.paid", { invoice: { entity: { id: "inv_loose", amount: 500, currency: "INR" } } }), "e").kind, "ignored");

// malformed input is a client error; no event id means we cannot dedupe, so we refuse
expectCode(() => parseRazorpayEvent("{not json", "e"), "VALIDATION_ERROR");
expectCode(() => parseRazorpayEvent(JSON.stringify({ event: "subscription.activated" }), "e"), "VALIDATION_ERROR");
expectCode(() => parseRazorpayEvent(body("subscription.activated", { subscription: { entity: subEntity() } }), null), "VALIDATION_ERROR");
expectCode(() => parseRazorpayEvent(body("subscription.activated", { subscription: { entity: subEntity() } }), ""), "VALIDATION_ERROR");

// ---- provider client -------------------------------------------------------------------------------------------------
type Call = { url: string; init: RequestInit };
function fakeFetch(status: number, json: unknown, calls: Call[]): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

async function main() {
  const calls: Call[] = [];
  const client = new RazorpayClient({ keyId: "rzp_test_key", keySecret: "rzp_test_secret", fetchImpl: fakeFetch(200, { id: "sub_NEW1", short_url: "https://rzp.io/s/abc" }, calls) });

  const created = await client.createSubscription({ providerPlanId: "plan_PRO_M", orgId: ORG, planId: "pro", interval: "monthly", totalCount: 120 });
  assert.equal(created.providerSubscriptionId, "sub_NEW1");
  assert.equal(created.shortUrl, "https://rzp.io/s/abc");
  assert.equal(calls[0]!.url, "https://api.razorpay.com/v1/subscriptions");
  assert.equal(calls[0]!.init.method, "POST");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Basic ${Buffer.from("rzp_test_key:rzp_test_secret").toString("base64")}`);
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    plan_id: "plan_PRO_M",
    total_count: 120,
    quantity: 1,
    customer_notify: 1,
    notes: { product: "growth-os", org_id: ORG, plan_id: "pro", interval: "monthly" },
  });

  const cancelCalls: Call[] = [];
  const canceller = new RazorpayClient({ keyId: "k", keySecret: "s", fetchImpl: fakeFetch(200, { id: "sub_X", status: "active" }, cancelCalls) });
  await canceller.cancelSubscription("sub_X", { atCycleEnd: true });
  assert.equal(cancelCalls[0]!.url, "https://api.razorpay.com/v1/subscriptions/sub_X/cancel");
  assert.deepEqual(JSON.parse(String(cancelCalls[0]!.init.body)), { cancel_at_cycle_end: 1 });

  // a plan that should start later says so; how a subscription is paid is read back from the provider
  const laterCalls: Call[] = [];
  const later = new RazorpayClient({ keyId: "k", keySecret: "s", fetchImpl: fakeFetch(200, { id: "sub_L", status: "active", payment_method: "upi", current_end: 1_802_592_000 }, laterCalls) });
  await later.createSubscription({ providerPlanId: "plan_PRO_M", orgId: ORG, planId: "pro", interval: "monthly", totalCount: 120, startAt: 1_802_592_000 });
  assert.equal(JSON.parse(String(laterCalls[0]!.init.body)).start_at, 1_802_592_000);
  const seen = await later.fetchSubscription("sub_L");
  assert.equal(laterCalls[1]!.url, "https://api.razorpay.com/v1/subscriptions/sub_L");
  assert.equal(laterCalls[1]!.init.method, "GET");
  assert.equal(laterCalls[1]!.init.body, undefined);
  assert.deepEqual([seen.status, seen.paymentMethod, seen.currentEnd?.getTime()], ["active", "upi", 1_802_592_000_000]);

  // creating a plan sends integer paise and the right period
  const planCalls: Call[] = [];
  const planner = new RazorpayClient({ keyId: "k", keySecret: "s", fetchImpl: fakeFetch(200, { id: "plan_NEW" }, planCalls) });
  const plan = await planner.createPlan({ name: "Pro", description: "Pro monthly", interval: "yearly", amountMinor: 11999000, currency: "INR" });
  assert.equal(plan.providerPlanId, "plan_NEW");
  assert.equal(planCalls[0]!.url, "https://api.razorpay.com/v1/plans");
  assert.deepEqual(JSON.parse(String(planCalls[0]!.init.body)), { period: "yearly", interval: 1, item: { name: "Pro", description: "Pro monthly", amount: 11999000, currency: "INR" } });
  await assert.rejects(() => planner.createPlan({ name: "x", description: "x", interval: "monthly", amountMinor: 12.5, currency: "INR" }), (err: unknown) => err instanceof AppError && err.code === "VALIDATION_ERROR");

  // a provider error becomes a typed error with a human message, and never echoes the keys back
  const failing = new RazorpayClient({ keyId: "rzp_test_key", keySecret: "rzp_test_secret", fetchImpl: fakeFetch(400, { error: { code: "BAD_REQUEST_ERROR", description: "The plan id is invalid" } }, []) });
  await assert.rejects(
    () => failing.createSubscription({ providerPlanId: "bad", orgId: ORG, planId: "pro", interval: "monthly", totalCount: 12 }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, "PROVIDER_ERROR");
      assert.ok(!/rzp_test/.test(err.message), "keys never appear in errors");
      return true;
    },
  );

  // keys missing: say so plainly instead of calling the provider
  assert.throws(() => new RazorpayClient({ keyId: "", keySecret: "", fetchImpl: fakeFetch(200, {}, []) }), (err: unknown) => err instanceof AppError && err.code === "INTERNAL_ERROR");

  console.log("billing razorpay tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
