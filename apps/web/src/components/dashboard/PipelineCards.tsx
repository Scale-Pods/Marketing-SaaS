import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Building2,
  BrainCircuit,
  CheckSquare,
  Send,
  Target,
  TrendingUp,
} from "lucide-react";

// `feature` keys match the sidebar, so a card shows only for screens the person can open.
const PIPELINE = [
  { href: "/clients", label: "Business profile", icon: Building2, desc: "Brand knowledge base", feature: "business" },
  { href: "/intelligence", label: "Intelligence", icon: BrainCircuit, desc: "AI business analysis", feature: "intelligence" },
  { href: "/trends", label: "Trends", icon: TrendingUp, desc: "Market signal scan", feature: "trends" },
  { href: "/strategy", label: "Strategy", icon: Target, desc: "Plan and approve", feature: "strategy" },
  { href: "/review", label: "Creative Review", icon: CheckSquare, desc: "Check and approve", feature: "review" },
  { href: "/publishing", label: "Publishing", icon: Send, desc: "Schedule and publish", feature: "publishing" },
  { href: "/analytics", label: "Analytics", icon: BarChart3, desc: "Insights and learning loop", feature: "analytics" },
] as const;

export function PipelineCards({ features }: { features: { feature: string; level: string }[] }) {
  const visible = PIPELINE.filter((s) => {
    const match = features.find((f) => f.feature === s.feature);
    return !match || match.level !== "none";
  });
  if (visible.length === 0) return null;

  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4 mt-6">
      {visible.map((s) => {
        const Icon = s.icon;
        return (
          <Link key={s.href} href={s.href} className="card p-5 group">
            <div className="flex items-center justify-between mb-3">
              <div className="panel h-10 w-10 !p-0 flex items-center justify-center">
                <Icon className="w-5 h-5 text-primary" />
              </div>
              <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
            </div>
            <div className="font-medium text-foreground">{s.label}</div>
            <div className="text-sm text-muted-foreground">{s.desc}</div>
          </Link>
        );
      })}
    </div>
  );
}
