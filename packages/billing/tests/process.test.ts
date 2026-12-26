import assert from "node:assert/strict";
import { parseRazorpayEvent, processBillingEvent, type ApplyOutcome, type BillingStore, type ParsedBillingEvent } from "../src";

const ORG = "22222222-2222-4222-8222-222222222222";
const body = (event: string, payload: Record<string, unknown>) => JSON.stringify({ event, created_at: 1_800_000_000, payload });

function ev(raw: string, id = "evt"): ParsedBillingEvent {
  const r = parseRazorpayEvent(raw, id);
  assert.equal(r.kind, "event");
  if (r.kind !== "event") throw new Error("unreachable");
  return r.event;
}

async function main() {
  const applied: Array<{ orgId: string; type: string }> = [];
  const store: BillingStore = {
    async applyEvent({ orgId, event }): Promise<ApplyOutcome> {
      applied.push({ orgId, type: event.type });
      return "applied";
    },
    async orgForSubscription(_p, sub) {
      return sub === "sub_known" ? ORG : null;
    },
  };

  // the organisation from our checkout notes is used as is
  const activated = ev(body("subscription.activated", { subscription: { entity: { id: "sub_known", plan_id: "plan_x", notes: { org_id: ORG, product: "growth-os" } } } }));
  assert.equal(await processBillingEvent(store, activated), "applied");
  assert.deepEqual(applied.pop(), { orgId: ORG, type: "activated" });

  // an invoice event finds its workspace through the subscription we recorded
  const invoice = ev(body("invoice.paid", { invoice: { entity: { id: "inv_1", subscription_id: "sub_known", amount: 100, currency: "INR" } } }));
  assert.equal(await processBillingEvent(store, invoice), "applied");
  assert.deepEqual(applied.pop(), { orgId: ORG, type: "invoice_paid" });

  // the account is shared: an invoice for a subscription we never made is another product's. Refusing it would make
  // Razorpay retry, and after a day of refusals switch our webhook off.
  const unknown = ev(body("invoice.paid", { invoice: { entity: { id: "inv_2", subscription_id: "sub_stranger", amount: 100, currency: "INR" } } }));
  assert.equal(await processBillingEvent(store, unknown), "ignored");
  assert.equal(applied.length, 0);

  console.log("billing process tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
