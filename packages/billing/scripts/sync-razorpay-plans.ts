// Creates the paid plans in Razorpay (monthly and yearly) and stores their ids on our `plans` table.
//
//   Dry run (default): shows what would be created.
//   pnpm --filter @growth-os/billing sync-plans            -> dry run
//   pnpm --filter @growth-os/billing sync-plans -- --apply -> creates plans in the account the keys belong to
//
// Needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (use TEST-mode keys), NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY in the environment (for example loaded from apps/web/.env.local). Plans that already
// have a Razorpay id are skipped, so it is safe to run again. Keys are never printed.
import { createClient } from "@supabase/supabase-js";
import { RazorpayClient } from "../src";

const apply = process.argv.includes("--apply");
const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};

async function main() {
  const db = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: plans, error } = await db.from("plans").select("*").eq("purchasable", true).order("sort_order");
  if (error) throw new Error(`could not read plans: ${error.message}`);
  const keyId = need("RAZORPAY_KEY_ID");
  if (apply && !keyId.startsWith("rzp_test_")) throw new Error("Refusing to create plans with a live key. Use rzp_test_ keys until launch.");
  const client = apply ? new RazorpayClient({ keyId, keySecret: need("RAZORPAY_KEY_SECRET") }) : null;

  for (const plan of plans ?? []) {
    for (const interval of ["monthly", "yearly"] as const) {
      const column = interval === "monthly" ? "provider_plan_monthly" : "provider_plan_yearly";
      const amountMinor = interval === "monthly" ? plan.monthly_price_minor : plan.yearly_price_minor;
      if (plan[column]) {
        process.stdout.write(`skip   ${plan.id} ${interval}: already ${plan[column]}\n`);
        continue;
      }
      process.stdout.write(`${apply ? "create" : "would create"} ${plan.id} ${interval}: ${plan.currency} ${(amountMinor / 100).toFixed(2)}\n`);
      if (!client) continue;
      const created = await client.createPlan({
        name: `${plan.name} (${interval})`,
        description: `${plan.name} ${interval} plan`,
        interval,
        amountMinor,
        currency: plan.currency,
      });
      const { error: updateError } = await db.from("plans").update({ [column]: created.providerPlanId } as never).eq("id", plan.id);
      if (updateError) throw new Error(`created ${created.providerPlanId} but could not store it: ${updateError.message}`);
      process.stdout.write(`       -> ${created.providerPlanId}\n`);
    }
  }
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
