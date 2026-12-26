/** What the billing screen needs to know about a plan. Built on the server from the `plans` and `plan_limits` tables. */
export interface PlanView {
  id: string;
  name: string;
  tagline: string;
  sortOrder: number;
  currency: string;
  monthlyPriceMinor: number;
  yearlyPriceMinor: number;
  /** null means unlimited */
  monthlyCredits: number | null;
  limits: { brands: number | null; channels: number | null; seats: number | null };
  features: string[];
  /** True when the plan can be bought online right now (it has a provider plan for the chosen interval). */
  canBuyMonthly: boolean;
  canBuyYearly: boolean;
  purchasable: boolean;
}

export interface SubscriptionView {
  status: "created" | "active" | "past_due" | "halted" | "paused" | "cancelled" | "completed";
  planId: string;
  interval: "monthly" | "yearly";
  periodEnd: string | null;
  graceEndsAt: string | null;
  cancelRequested: boolean;
  /** A plan chosen to start when this one ends, and whether its payment has been approved. */
  nextPlanId: string | null;
  nextConfirmed: boolean;
}

/** Prices are stored as integers in the smallest unit (paise). */
export function formatMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(minor / 100);
}

interface PlanRow {
  id: string;
  name: string;
  tagline: string | null;
  sort_order: number;
  currency: string;
  monthly_price_minor: number;
  yearly_price_minor: number;
  provider_plan_monthly: string | null;
  provider_plan_yearly: string | null;
  purchasable: boolean;
  features: string[];
}
interface LimitRow {
  plan_id: string;
  key: string;
  value: number;
}

/** Turn `plans` and `plan_limits` rows into what the screens show. A limit of -1 means unlimited (null here). */
export function buildPlanViews(plans: PlanRow[], limits: LimitRow[]): PlanView[] {
  const limitOf = (planId: string, key: string): number | null => {
    const v = limits.find((l) => l.plan_id === planId && l.key === key)?.value;
    return v === undefined || v === -1 ? null : v;
  };
  return plans.map((p) => ({
    id: p.id,
    name: p.name,
    tagline: p.tagline ?? "",
    sortOrder: p.sort_order,
    currency: p.currency,
    monthlyPriceMinor: p.monthly_price_minor,
    yearlyPriceMinor: p.yearly_price_minor,
    monthlyCredits: limitOf(p.id, "credits_month"),
    limits: { brands: limitOf(p.id, "brands"), channels: limitOf(p.id, "channels"), seats: limitOf(p.id, "seats") },
    features: p.features,
    purchasable: p.purchasable,
    canBuyMonthly: p.purchasable && Boolean(p.provider_plan_monthly),
    canBuyYearly: p.purchasable && Boolean(p.provider_plan_yearly),
  }));
}
