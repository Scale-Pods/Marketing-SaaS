// PLACEHOLDER, NOT FINAL — plan names, prices, and credit amounts are not decided yet.
// Replace this file in one place once final pricing and Razorpay plans are confirmed.

export interface BillingPlanPlaceholder {
  id: string;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  yearlyPriceInr: number;
  monthlyCredits: number;
  recommended?: boolean;
  features: string[];
}

export const PLACEHOLDER_PLANS: BillingPlanPlaceholder[] = [
  {
    id: "starter-placeholder",
    name: "Starter",
    tagline: "For solo founders testing AI workflows",
    monthlyPriceInr: 1499,
    yearlyPriceInr: 1199,
    monthlyCredits: 250,
    features: [
      "1 brand workspace",
      "250 monthly AI credits",
      "Google News & RSS trend watches",
      "Scheduled publishing queue",
    ],
  },
  {
    id: "growth-placeholder",
    name: "Growth",
    tagline: "For growing marketing teams & brands",
    monthlyPriceInr: 3999,
    yearlyPriceInr: 3199,
    monthlyCredits: 1000,
    recommended: true,
    features: [
      "Up to 5 brands",
      "1,000 monthly AI credits",
      "Full intelligence & strategy suite",
      "Slack & webhook trend alerts",
    ],
  },
  {
    id: "scale-placeholder",
    name: "Scale",
    tagline: "For agencies & multi-brand teams",
    monthlyPriceInr: 8999,
    yearlyPriceInr: 7199,
    monthlyCredits: 3000,
    features: [
      "Unlimited brands",
      "3,000 monthly AI credits",
      "Priority job queue & team roles",
      "Dedicated onboarding support",
    ],
  },
];

