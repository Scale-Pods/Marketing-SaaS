import { TrendingUp, Target, Wand2, CheckSquare, Send, BarChart3, BrainCircuit, Check } from "lucide-react";

const LOOP = [
  { name: "Research", icon: TrendingUp },
  { name: "Plan", icon: Target },
  { name: "Create", icon: Wand2 },
  { name: "Review", icon: CheckSquare },
  { name: "Publish", icon: Send },
  { name: "Measure", icon: BarChart3 },
  { name: "Learn", icon: BrainCircuit },
];

/**
 * A glass "product preview" for the hero: the seven-step loop as a pipeline, and a draft waiting
 * for approval. Decorative only (aria-hidden): it shows no real data or numbers.
 */
export function HeroPreview() {
  return (
    <div aria-hidden="true" className="relative mx-auto mt-16 max-w-4xl">
      <div className="orb -left-10 top-10 h-48 w-48 bg-primary/30" />
      <div className="orb -right-10 bottom-0 h-56 w-56 bg-secondary/30" />

      <div className="card relative overflow-hidden text-left">
        {/* Window bar */}
        <div className="flex items-center gap-2 px-5 py-3.5">
          <span className="h-2.5 w-2.5 rounded-full bg-destructive/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-primary/60" />
          <span className="h-2.5 w-2.5 rounded-full bg-secondary/60" />
          <span className="ml-3 text-[11px] font-medium text-muted-foreground">Growth OS · This week</span>
        </div>

        {/* Pipeline */}
        <div className="grid grid-cols-4 gap-2 px-5 pb-4 sm:grid-cols-7">
          {LOOP.map((step, i) => {
            const Icon = step.icon;
            const done = i < 4;
            return (
              <div key={step.name} style={{ "--i": i } as React.CSSProperties} className="loop-step panel flex flex-col items-center gap-1.5 !px-2 !py-3">
                <Icon className={done ? "h-4 w-4 text-primary" : "h-4 w-4 text-muted-foreground"} />
                <span className="text-[11px] font-medium text-foreground">{step.name}</span>
                <span className={done ? "h-1 w-8 rounded-full bg-primary/60" : "h-1 w-8 rounded-full bg-fill-primary"} />
              </div>
            );
          })}
        </div>

        {/* A draft waiting for approval */}
        <div className="grid gap-3 px-5 pb-5 sm:grid-cols-[1.4fr_1fr]">
          <div className="panel space-y-2.5 !p-4">
            <div className="flex items-center justify-between">
              <span className="badge badge-blue">LinkedIn</span>
              <span className="badge badge-orange">Needs review</span>
            </div>
            <div className="space-y-1.5">
              <div className="skeleton h-2.5 w-11/12" />
              <div className="skeleton h-2.5 w-9/12" />
              <div className="skeleton h-2.5 w-10/12" />
            </div>
          </div>
          <div className="panel flex flex-col justify-between gap-3 !p-4">
            <div className="text-xs font-semibold text-foreground">Approval</div>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-primary">
                <Check className="h-3 w-3" />
              </span>
              Brand voice checked
            </div>
            <div className="btn-primary !py-1.5 text-xs">Approve and schedule</div>
          </div>
        </div>
      </div>
    </div>
  );
}
