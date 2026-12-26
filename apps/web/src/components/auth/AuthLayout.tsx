import Link from "next/link";
import { Layers, Send, ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LivingBackground } from "@/components/motion/LivingBackground";
import { AuthVideos } from "./AuthVideos";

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
      <LivingBackground />
      {/* Over video, so this panel is light-on-dark in both themes: its colours are fixed, not taken from the theme. */}
      <aside className="relative hidden overflow-hidden bg-[#04070D] lg:flex flex-col justify-between p-12">
        <AuthVideos />
        {/* darkened so the words stay readable over any clip */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/50 to-black/45" />

        <div className="relative z-10">
          <Link href="/" aria-label="ScalePods Growth OS home" className="inline-flex">
            <img src="/brand/logo-white.png" alt="ScalePods" className="h-8 w-auto" />
          </Link>
        </div>

        <div className="relative z-10 max-w-lg space-y-8 [text-shadow:0_1px_12px_rgb(0_0_0_/_0.55)]">
          <h2 className="text-4xl font-semibold tracking-tighter text-white">
            Run your whole marketing loop <span className="accent-serif text-5xl !text-[#B1D997]">in one place</span>
          </h2>
          <ul className="space-y-3">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3 rounded-2xl border border-white/15 bg-black/35 p-4 backdrop-blur-md">
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#B1D997]" />
                <div>
                  <p className="text-sm font-medium text-white">{title}</p>
                  <p className="text-xs text-white/80">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 text-xs text-white/70">ScalePods Growth OS</p>
      </aside>

      <main className="auth-main relative flex flex-col items-center justify-center p-6 sm:p-10">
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
