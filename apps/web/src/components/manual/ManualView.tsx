import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BellRing,
  BookOpen,
  BrainCircuit,
  Building2,
  CalendarDays,
  CheckSquare,
  Clapperboard,
  Film,
  Inbox,
  KanbanSquare,
  LayoutDashboard,
  Lightbulb,
  LogIn,
  Newspaper,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Wand2,
  Zap,
} from "lucide-react";
import { MANUAL_PROMISES, MANUAL_WORDS, visibleManual } from "@growth-os/shared";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  business: Building2,
  intelligence: BrainCircuit,
  trends: TrendingUp,
  trend_alerts: BellRing,
  strategy: Target,
  studio: Wand2,
  carousel_studio: Clapperboard,
  video_studio: Film,
  review: CheckSquare,
  calendar: CalendarDays,
  publishing: Send,
  blog: Newspaper,
  board: KanbanSquare,
  analytics: BarChart3,
  leads: Inbox,
  automations: Zap,
  settings: Settings,
  channels: Share2,
  team: Users,
  platform: Activity,
  signing_in: LogIn,
};

/** The manual, showing only the screens this person can open. Jump links are plain anchors, so no client code. */
export function ManualView({ role, features }: { role: string; features: { feature: string; level: string }[] }) {
  const { groups, quickStart } = visibleManual(role, features);
  const manager = role === "owner" || role === "admin";

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <p className="text-sm text-muted-foreground">
        {manager
          ? "Every screen in the menu, what it is for and how to use it. New here? Follow the steps below once, in order."
          : "The screens you can open, what each is for and how to use it. An owner or admin sees the rest."}
      </p>

      <section className="card p-5 md:p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Lightbulb className="w-4 h-4 text-primary" /> Start here
        </h2>
        <p className="text-xs text-muted-foreground mt-1 mb-4">Each step feeds the next.</p>
        <ol className="space-y-2.5">
          {quickStart.map((s, i) => (
            <li key={s.id} className="flex items-start gap-3">
              <span className="shrink-0 h-6 w-6 rounded-full bg-primary text-ctaText flex items-center justify-center text-[11px] font-semibold">
                {i + 1}
              </span>
              <p className="text-sm text-muted-foreground pt-0.5">
                <Link href={s.href} className="font-semibold text-foreground hover:text-primary">
                  {s.label}
                </Link>
                {": "}
                {s.text}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <nav aria-label="Jump to a screen" className="flex gap-2 flex-wrap">
        {groups.flatMap((g) =>
          g.entries.map((e) => (
            <a
              key={e.id}
              href={`#${e.id}`}
              className="px-3 py-1.5 rounded-full text-xs font-semibold border border-border bg-fill-tertiary text-muted-foreground hover:text-foreground hover:bg-fill-secondary transition-colors"
            >
              {e.label}
            </a>
          ))
        )}
      </nav>

      {groups.map((group) => (
        <section key={group.section} className="space-y-3">
          <div>
            <h2 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{group.section}</h2>
            <p className="text-sm text-muted-foreground mt-0.5">{group.blurb}</p>
          </div>
          {group.entries.map((entry) => {
            const Icon = ICONS[entry.id] ?? BookOpen;
            return (
              <article key={entry.id} id={entry.id} className="card p-4 md:p-5 scroll-mt-20">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="panel w-9 h-9 flex items-center justify-center text-primary shrink-0">
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-foreground">{entry.label}</h3>
                      <p className="text-xs text-muted-foreground mt-0.5">{entry.what}</p>
                    </div>
                  </div>
                  <Link
                    href={entry.href}
                    aria-label={`Open ${entry.label}`}
                    className="shrink-0 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-fill-tertiary transition-colors"
                  >
                    Open <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>

                <ol className="mt-4 space-y-2">
                  {entry.steps.map((step, i) => (
                    <li key={step} className="flex items-start gap-2.5 text-sm text-muted-foreground">
                      <span className="shrink-0 mt-0.5 h-5 w-5 rounded-full bg-fill-secondary text-foreground flex items-center justify-center text-[10px] font-semibold">
                        {i + 1}
                      </span>
                      <span className="leading-relaxed">{step}</span>
                    </li>
                  ))}
                </ol>

                {entry.tip && (
                  <p className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-fill-tertiary px-3 py-2 text-xs text-muted-foreground">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
                    <span>{entry.tip}</span>
                  </p>
                )}
              </article>
            );
          })}
        </section>
      ))}

      <section className="card p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground mb-3">
          <ShieldCheck className="w-4 h-4 text-primary" /> Two things that cannot happen by accident
        </h2>
        <ul className="space-y-2 text-sm text-muted-foreground">
          {MANUAL_PROMISES.map((p) => (
            <li key={p.title}>
              <span className="font-medium text-foreground">{p.title}</span> {p.text}
            </li>
          ))}
        </ul>
      </section>

      <section className="card p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Words used here</h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          {MANUAL_WORDS.map((w) => (
            <div key={w.term}>
              <dt className="text-sm font-medium text-foreground">{w.term}</dt>
              <dd className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{w.text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
