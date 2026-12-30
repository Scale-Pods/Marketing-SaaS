import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { journeySteps, nextStep, type JourneyFacts } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { JourneyStrip } from "./JourneyStrip";

/** The Dashboard's main card: the one thing to do next, and the whole journey under it. */
export function NextStepCard({ facts, role, features }: { facts: JourneyFacts; role: string; features: { feature: string; level: string }[] }) {
  const next = nextStep(facts, role, features);
  const steps = journeySteps(facts, role, features);
  if (steps.length < 2) return null;
  return (
    <Card className="mt-6 space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-xs font-semibold text-primary">{next ? "Your next step" : "All caught up"}</p>
          <h2 className="mt-1 flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
            {!next && <CheckCircle2 aria-hidden className="h-5 w-5 shrink-0 text-primary" />}
            {next?.title ?? "Nothing needs you right now"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{next?.text ?? "When something does, it appears here first."}</p>
        </div>
        {next && (
          <Link href={next.href} className="btn-primary inline-flex min-h-[44px] items-center gap-2 !px-5 text-sm">
            {next.label} <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </div>
      <JourneyStrip steps={steps} next={next?.step} />
    </Card>
  );
}
