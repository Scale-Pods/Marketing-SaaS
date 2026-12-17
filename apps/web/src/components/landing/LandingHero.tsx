import Link from "next/link";
import { ArrowRight, ShieldCheck, Cpu, Layers } from "lucide-react";
import { HeroPreview } from "./HeroPreview";
import { Reveal } from "@/components/ui/Reveal";

export function LandingHero() {
  return (
    <section className="relative overflow-hidden pt-16 pb-20 md:pt-24 md:pb-28">
      {/* Background: floating colour orbs and a faint grid that fades out toward the bottom */}
      <div className="orb left-1/2 top-0 h-[360px] w-[620px] -translate-x-1/2 bg-primary/20" />
      <div className="orb left-[8%] top-1/3 h-[260px] w-[300px] bg-secondary/20" />
      <div className="orb right-[6%] top-[18%] h-[240px] w-[280px] bg-destructive/10" />
      <div
        className="grid-overlay pointer-events-none absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_75%)]"
        aria-hidden="true"
      />

      <div className="relative max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        {/* Status Pill */}
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full glass text-primary text-xs font-medium mb-8">
          <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
          <span>Continuous Growth OS • The 7-Step Marketing Loop</span>
        </div>

        {/* Hero Title */}
        <h1 className="text-4xl sm:text-6xl lg:text-7xl font-semibold tracking-tight text-foreground leading-[1.1] mb-6">
          The operating system for{" "}
          <span className="accent-serif font-normal italic text-primary">
            modern marketing
          </span>
        </h1>

        {/* Hero Subtitle */}
        <p className="text-base sm:text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto leading-relaxed mb-10">
          Turn audience signals and brand knowledge into published, high-converting campaigns. Research breakout trends, generate on-brand creatives, orchestrate team approvals, and auto-publish across networks.
        </p>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 max-w-md mx-auto mb-14">
          <Link
            href="/signup"
            className="w-full sm:w-auto btn-primary inline-flex items-center justify-center gap-2 text-sm md:text-base font-semibold !px-7 !py-3"
          >
            <span>Create workspace</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/login"
            className="panel w-full sm:w-auto inline-flex items-center justify-center gap-2 text-sm md:text-base font-medium !px-7 !py-3 hover:bg-fill-secondary text-foreground transition-all"
          >
            Sign in
          </Link>
        </div>

        {/* Technical Value Badges */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl mx-auto pt-6 text-left">
          <div className="flex items-start gap-3 panel !p-3.5">
            <Cpu className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-foreground">Multi-Modal AI Studio</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">Brand-voice trained copy, carousels, and video scripts</div>
            </div>
          </div>

          <div className="flex items-start gap-3 panel !p-3.5">
            <ShieldCheck className="w-5 h-5 text-secondary shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-foreground">Isolated Tenancy & RLS</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">Postgres database-level security across all brands</div>
            </div>
          </div>

          <div className="flex items-start gap-3 panel !p-3.5">
            <Layers className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-foreground">Automated Publishing</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">Reliable queue execution with failover retries</div>
            </div>
          </div>
        </div>

        <Reveal delay={120}>
          <HeroPreview />
        </Reveal>
      </div>
    </section>
  );
}
