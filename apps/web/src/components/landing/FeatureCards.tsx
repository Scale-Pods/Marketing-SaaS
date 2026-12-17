import React from "react";
import { Building2, Clapperboard, SendHorizontal, Check, Sparkles } from "lucide-react";
import { Reveal } from "@/components/ui/Reveal";

interface FeatureCardProps {
  title: string;
  tag: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: "green" | "blue" | "orange";
  highlights: string[];
}

const FEATURES: FeatureCardProps[] = [
  {
    title: "Multi-Brand Intelligence Brain",
    tag: "Brand Isolation",
    description: "Every brand has its own identity vault: custom logos, brand colors, typography, tone of voice, ICP definitions, and product offerings.",
    icon: Building2,
    tone: "green",
    highlights: [
      "Strict multi-tenant Row-Level Security (RLS) data isolation",
      "Tone of voice guidelines enforced across all AI generations",
      "Multiple brand switching under a single master organization",
    ],
  },
  {
    title: "Omni-Channel Content Factory",
    tag: "Multi-Modal Creation",
    description: "Generate ready-to-publish assets tailored to each social network: LinkedIn slide decks, short-form video scripts, and SEO blog articles.",
    icon: Clapperboard,
    tone: "blue",
    highlights: [
      "Visual Carousel Studio with automated slide formatting & PDF export",
      "Short-form video script generator with teleprompter timing",
      "Collaborative review pipeline with brand compliance scoring",
    ],
  },
  {
    title: "Resilient Publishing & Queue Engine",
    tag: "Autonomous Dispatch",
    description: "Reliable background publishing worker architecture. Direct social API connections with automatic token refresh, rate limit handling, and failover retries.",
    icon: SendHorizontal,
    tone: "orange",
    highlights: [
      "Visual drag-and-drop editorial calendar across all channels",
      "Autonomous pg-boss queue distribution engine",
      "Real-time dispatch telemetry and instant error notifications",
    ],
  },
];

export function FeatureCards() {
  return (
    <section id="features" className="py-20 md:py-28 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="text-center max-w-2xl mx-auto mb-16">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/15 text-primary text-xs font-medium mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Built For Scale</span>
          </div>
          <h2 className="text-3xl md:text-4xl font-semibold tracking-tight text-foreground">
            Architected for <span className="accent-serif italic font-normal text-primary">enterprise velocity</span>
          </h2>
          <p className="text-sm md:text-base text-muted-foreground mt-3">
            Three foundational pillars powering complete end-to-end marketing automation.
          </p>
        </div>

        {/* 3 Feature Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
          {FEATURES.map((feature, idx) => {
            const Icon = feature.icon;
            const accentColor =
              feature.tone === "blue"
                ? "text-secondary border-secondary/30 bg-secondary/10"
                : feature.tone === "orange"
                ? "text-destructive bg-destructive/10"
                : "text-primary bg-primary/10";

            const glow =
              feature.tone === "blue" ? "var(--accent-blue)" : feature.tone === "orange" ? "var(--accent-orange)" : "var(--accent-green)";

            return (
              <Reveal key={feature.title} delay={idx * 90} className="h-full">
              <div
                className="card card-glow p-8 flex h-full flex-col justify-between group"
                style={{ ["--glow" as string]: glow } as React.CSSProperties}
              >
                <div>
                  <div className="flex items-center justify-between mb-6">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${accentColor}`}>
                      <Icon className="w-6 h-6" />
                    </div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 panel !rounded-full text-muted-foreground">
                      {feature.tag}
                    </span>
                  </div>

                  <h3 className="text-xl font-semibold text-foreground mb-3 group-hover:text-primary transition-colors">
                    {feature.title}
                  </h3>

                  <p className="text-sm text-muted-foreground leading-relaxed mb-6">
                    {feature.description}
                  </p>
                </div>

                <ul className="space-y-3 pt-6">
                  {feature.highlights.map((highlight, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 text-xs text-foreground/80">
                      <div className="w-4 h-4 rounded-full bg-primary/15 flex items-center justify-center shrink-0 mt-0.5 text-primary">
                        <Check className="w-3 h-3" />
                      </div>
                      <span>{highlight}</span>
                    </li>
                  ))}
                </ul>
              </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
