"use client";

import { useEffect, useReducer } from "react";

const NUDGES_MS = [0, 150, 600];

/**
 * Draws nothing. The React inside Next 15 can miss that a refreshed page has arrived when the server answers quickly: the
 * screen then stayed old after a save or an approval until the next click (measured: 5 of 17 saves). Any update anywhere
 * makes React look again, so this makes one each time page data has come in. Take it out after moving to Next 16, once
 * saving and approving have been measured without it.
 */
export function RefreshNudge() {
  const [, nudge] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (typeof PerformanceObserver === "undefined") return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const observer = new PerformanceObserver((list) => {
      const page = list.getEntriesByType("resource").some((e) => {
        if ((e as PerformanceResourceTiming).initiatorType !== "fetch") return false;
        const url = new URL(e.name, location.href);
        return url.origin === location.origin && !url.pathname.startsWith("/api/");
      });
      if (!page) return;
      for (const ms of NUDGES_MS) {
        const t = setTimeout(() => {
          timers.delete(t);
          nudge();
        }, ms);
        timers.add(t);
      }
    });
    observer.observe({ type: "resource" });
    return () => {
      observer.disconnect();
      timers.forEach(clearTimeout);
    };
  }, []);
  return null;
}
