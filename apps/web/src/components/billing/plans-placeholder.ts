// PLACEHOLDER, NOT FINAL — plan names, prices, limits, and credit packs are not decided yet.
// Replace this file in one place once final pricing and Razorpay plans are confirmed.

export interface BillingPlanPlaceholder {
  id: string;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  yearlyPriceInr: number;
  monthlyCredits: number;
  limits: {
    brands: number | null;
    channels: number | null;
    seats: number | null;
  };
  recommended?: boolean;
  features: string[];
}

export interface CreditPackPlaceholder {
  id: string;
  name: string;
  credits: number;
  priceInr: number;
  note: string;
}

export const PLACEHOLDER_PLANS: BillingPlanPlaceholder[] = [
  {
    id: "starter-placeholder",
    name: "Starter",
    tagline: "For solo founders testing AI workflows",
    monthlyPriceInr: 1499,
    yearlyPriceInr: 1199,
    monthlyCredits: 250,
    limits: { brands: 1, channels: 3, seats: 2 },
    features: [
      "1 brand workspace · 3 channels · 2 seats",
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
    limits: { brands: 5, channels: 15, seats: 5 },
    recommended: true,
    features: [
      "Up to 5 brands · 15 channels · 5 seats",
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
    limits: { brands: null, channels: null, seats: null },
    features: [
      "Unlimited brands, channels & seats",
      "3,000 monthly AI credits",
      "Priority job queue & team roles",
      "Dedicated onboarding support",
    ],
  },
];

export const PLACEHOLDER_CREDIT_PACKS: CreditPackPlaceholder[] = [
  {
    id: "pack-100",
    name: "Top-up 100",
    credits: 100,
    priceInr: 499,
    note: "Quick boost for extra posts or scans",
  },
  {
    id: "pack-500",
    name: "Booster 500",
    credits: 500,
    priceInr: 1999,
    note: "Best for busy campaign weeks",
  },
  {
    id: "pack-1500",
    name: "Studio 1,500",
    credits: 1500,
    priceInr: 4999,
    note: "High-volume image & video creation",
  },
];
