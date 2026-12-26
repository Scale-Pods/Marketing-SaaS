import assert from "node:assert/strict";
import { planChangeMethod, switchAtPeriodEnd, type SwitchDeps } from "../src";

/** Razorpay can change a plan in place only for cards. Anyone else gets a new subscription from the period's end. */
assert.equal(planChangeMethod("card"), "update");
for (const method of ["upi", "UPI", "emandate", null, ""]) assert.equal(planChangeMethod(method), "switch", String(method));

const input = {
  currentSubscriptionId: "sub_old",
  cancelAlreadyRequested: false,
  previousNextId: null as string | null,
  create: { providerPlanId: "plan_new", orgId: "o", planId: "agency", interval: "monthly" as const, totalCount: 120, startAt: 1_802_592_000 },
};

function fake(over: { failCancel?: string[]; status?: Record<string, string>; failRecord?: boolean } = {}) {
  const log: string[] = [];
  const deps: SwitchDeps = {
    gateway: {
      async createSubscription() {
        log.push("create");
        return { providerSubscriptionId: "sub_new", shortUrl: null };
      },
      async cancelSubscription(id, { atCycleEnd }) {
        if (over.failCancel?.includes(id)) throw new Error(`cannot cancel ${id}`);
        log.push(`cancel ${id} ${atCycleEnd ? "at-end" : "now"}`);
      },
      async fetchSubscription(id) {
        return { status: over.status?.[id] ?? "active", paymentMethod: "upi", currentEnd: null };
      },
    },
    async markCancelRequested() {
      log.push("mark");
    },
    async recordNext(id) {
      if (over.failRecord && id) throw new Error("database down");
      log.push(`record ${id}`);
    },
  };
  return { deps, log };
}

async function main() {
  // the new one is made, the old one is stopped, and only then is the new one handed out to be approved
  let f = fake();
  assert.deepEqual(await switchAtPeriodEnd(f.deps, input), { nextSubscriptionId: "sub_new" });
  assert.deepEqual(f.log, ["create", "cancel sub_old at-end", "mark", "record sub_new"]);

  // already set to end: it is not cancelled twice
  f = fake();
  await switchAtPeriodEnd(f.deps, { ...input, cancelAlreadyRequested: true });
  assert.deepEqual(f.log, ["create", "record sub_new"]);

  // the old one cannot be stopped: the new one is thrown away, so nobody is charged twice
  f = fake({ failCancel: ["sub_old"] });
  await assert.rejects(() => switchAtPeriodEnd(f.deps, input), /cannot cancel sub_old/);
  assert.deepEqual(f.log, ["create", "cancel sub_new now"]);

  // it could not be written down: the new one is thrown away too
  f = fake({ failRecord: true });
  await assert.rejects(() => switchAtPeriodEnd(f.deps, input), /database down/);
  assert.deepEqual(f.log, ["create", "cancel sub_old at-end", "mark", "cancel sub_new now"]);

  // choosing again replaces the earlier choice, which is stopped first
  f = fake();
  await switchAtPeriodEnd(f.deps, { ...input, previousNextId: "sub_first", cancelAlreadyRequested: true });
  assert.deepEqual(f.log, ["cancel sub_first now", "record null", "create", "record sub_new"]);

  // the earlier choice is still live and will not cancel: nothing new is made
  f = fake({ failCancel: ["sub_first"] });
  await assert.rejects(() => switchAtPeriodEnd(f.deps, { ...input, previousNextId: "sub_first" }), /cannot cancel sub_first/);
  assert.deepEqual(f.log, []);

  // the earlier choice is already dead: carry on
  f = fake({ failCancel: ["sub_first"], status: { sub_first: "cancelled" } });
  await switchAtPeriodEnd(f.deps, { ...input, previousNextId: "sub_first", cancelAlreadyRequested: true });
  assert.deepEqual(f.log, ["record null", "create", "record sub_new"]);

  console.log("billing switch tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
