"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Cookie } from "lucide-react";

const STORAGE_KEY = "sp-cookie-consent";

export function CookieConsentBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (!saved) setVisible(true);
    } catch {
      setVisible(true);
    }
  }, []);

  function choose(value: "essential" | "all") {
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Ignore storage failures in restricted browsers.
    }
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label="Cookie consent"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-3xl rounded-2xl border border-glass-border bg-card/95 p-4 shadow-2xl backdrop-blur-xl sm:p-5"
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-glass-border bg-fill-tertiary text-primary">
            <Cookie className="h-4 w-4" />
          </div>
          <div className="space-y-1 text-xs">
            <p className="font-semibold text-foreground">Cookie preferences</p>
            <p className="leading-relaxed text-muted-foreground">
              We use essential cookies to keep you signed in. Optional analytics cookies are off unless you accept them.{" "}
              <Link href="/legal/privacy" className="font-medium text-primary hover:underline">
                Privacy policy
              </Link>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:flex-shrink-0">
          <button
            type="button"
            onClick={() => choose("essential")}
            className="min-h-[40px] rounded-xl border border-glass-border bg-panel px-4 py-2 text-xs font-semibold text-foreground hover:bg-fill-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Decline non-essential
          </button>
          <button
            type="button"
            onClick={() => choose("all")}
            className="min-h-[40px] rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-ctaText hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}
