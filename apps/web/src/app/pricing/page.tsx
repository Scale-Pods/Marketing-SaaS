import { LandingNav } from "@/components/landing/LandingNav";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { PublicPricingView } from "@/components/public/PublicPricingView";
import { buildPlanViews } from "@/components/billing/plan-view";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { createLogger } from "@growth-os/shared";

export const dynamic = "force-dynamic";

const log = createLogger({ service: "web", route: "pricing" });

/** Plans are public configuration: read on the server (visitors are not signed in) and never hard-coded in the UI. */
async function loadPublicPlans() {
  try {
    const db = createAdminClient();
    const [plans, limits] = await Promise.all([
      db.from("plans").select("*").eq("purchasable", true).order("sort_order"),
      db.from("plan_limits").select("plan_id, key, value").in("key", ["brands", "channels", "seats", "credits_month"]),
    ]);
    if (plans.error || limits.error) throw new Error(plans.error?.message ?? limits.error?.message);
    return buildPlanViews(plans.data ?? [], limits.data ?? []);
  } catch (e) {
    // The page still renders (with a message); the failure is logged, not hidden.
    log.error("could not load plans", { error: e instanceof Error ? e.message : String(e) });
    return [];
  }
}

export default async function PricingPage() {
  const plans = await loadPublicPlans();
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <LandingNav />
      <main className="flex-1">
        <PublicPricingView plans={plans} />
      </main>
      <LandingFooter />
    </div>
  );
}
