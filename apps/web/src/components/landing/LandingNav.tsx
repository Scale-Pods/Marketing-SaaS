import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";

export function LandingNav() {
  return (
    <header className="topbar sticky top-0 z-50 w-full">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand Logo */}
        <Link href="/" aria-label="ScalePods Growth OS home" className="flex items-center gap-2.5 group">
          <img src="/brand/logo-white.png" alt="ScalePods" className="h-7 w-auto hidden dark:block" />
          <img src="/brand/logo-black.png" alt="ScalePods" className="h-7 w-auto dark:hidden" />
          <span className="hidden sm:inline-block text-[10px] uppercase tracking-wider font-semibold whitespace-nowrap px-1.5 py-0.5 rounded bg-primary/15 text-primary">
            Growth OS
          </span>
        </Link>

        {/* Center Nav Links */}
        <nav className="hidden lg:flex items-center gap-8 whitespace-nowrap text-sm font-medium text-muted-foreground">
          <a href="/#loop" className="hover:text-foreground transition-colors">
            The 7-Step Loop
          </a>
          <a href="/#features" className="hover:text-foreground transition-colors">
            Capabilities
          </a>
          <Link href="/manual" className="hover:text-foreground transition-colors">
            User Manual
          </Link>
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-3 whitespace-nowrap">
          <ThemeToggle />
          <Link
            href="/login"
            className="hidden sm:inline-flex items-center justify-center text-xs md:text-sm font-medium px-4 py-2 rounded-xl text-foreground hover:bg-fill-secondary transition-colors"
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="btn-primary inline-flex items-center justify-center gap-1.5 text-xs md:text-sm font-medium !px-4 !py-2"
          >
            <span className="hidden sm:inline">Create workspace</span>
            <span className="sm:hidden">Get started</span>
            <ArrowRight className="w-3.5 h-3.5 hidden sm:block" />
          </Link>
        </div>
      </div>
    </header>
  );
}
