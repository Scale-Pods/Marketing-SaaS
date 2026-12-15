import Link from "next/link";
import { Layers, Send, ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";

const POINTS = [
  { icon: Layers, title: "Multi-modal AI Studio", text: "Brand-voice posts, carousels and video scripts in one place." },
  { icon: ShieldCheck, title: "Isolated by design", text: "Every workspace and brand is kept apart at the database." },
  { icon: Send, title: "Reliable publishing", text: "Queued posts, retries and a clear status for every channel." },
];

function Logo({ className }: { className: string }) {
  return (
    <Link href="/" aria-label="ScalePods Growth OS home" className="inline-flex">
      {/* White logo on dark, black logo on light. */}
      <img src="/brand/logo-white.png" alt="ScalePods" className={`${className} hidden dark:block`} />
      <img src="/brand/logo-black.png" alt="ScalePods" className={`${className} dark:hidden`} />
    </Link>
  );
}

/** Split screen for sign in, sign up and password pages: brand panel on the left (large screens), the form on the right. */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen grid lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-fill-tertiary lg:flex flex-col justify-between p-12">
        <div className="pointer-events-none absolute -top-24 -left-24 h-[420px] w-[420px] rounded-full bg-primary/15 blur-[120px]" />
        <div className="pointer-events-none absolute bottom-0 right-0 h-[360px] w-[360px] rounded-full bg-secondary/15 blur-[120px]" />

        <div className="relative z-10">
          <Logo className="h-8 w-auto" />
        </div>

        <div className="relative z-10 max-w-lg space-y-8">
          <h2 className="text-4xl font-semibold tracking-tighter text-foreground">
            Run your whole marketing loop <span className="accent-serif text-5xl">in one place</span>
          </h2>
          <ul className="space-y-3">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="panel flex items-start gap-3 !p-4">
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium text-foreground">{title}</p>
                  <p className="text-xs text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 text-xs text-muted-foreground">ScalePods Growth OS</p>
      </aside>

      <main className="relative flex flex-col items-center justify-center p-6 sm:p-10">
        <div className="absolute right-6 top-6 z-20">
          <ThemeToggle />
        </div>
        <div className="absolute left-6 top-6 lg:hidden">
          <Logo className="h-7 w-auto" />
        </div>
        {children}
      </main>
    </div>
  );
}
