"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { PodLoader } from "@/components/ui/PodLoader";
import { usePageLoading } from "@/lib/client/route-loading";

/** A click that leads nowhere must not leave the line running. */
const GIVE_UP_MS = 8000;

/** The page a click on a link leads to inside this app, or null. */
function destination(e: MouseEvent): string | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return null;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return null;
  return `${url.pathname}?${url.searchParams}`;
}

/** The line under the top bar: runs from the click until the new screen's content is there, with the logo rolling at its head. */
export function RouteProgress() {
  const here = `${usePathname()}?${useSearchParams()}`;
  const loading = usePageLoading();
  // the address that was open when a link was clicked; still waiting while it has not changed
  const [leaving, setLeaving] = useState<string | null>(null);
  const current = useRef(here);

  useEffect(() => {
    current.current = here;
    setLeaving(null);
  }, [here]);

  useEffect(() => {
    // before the link's own handler, which stops the browser's default
    const onClick = (e: MouseEvent) => {
      const to = destination(e);
      if (to && to !== current.current) setLeaving(current.current);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setLeaving(null), GIVE_UP_MS);
    return () => clearTimeout(id);
  }, [leaving]);

  const running = loading || leaving === here;
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  useEffect(() => {
    if (running) return setPhase("running");
    setPhase((p) => (p === "running" ? "done" : p));
    // back to the start once it has faded
    const id = setTimeout(() => setPhase("idle"), 600);
    return () => clearTimeout(id);
  }, [running]);

  return (
    <div aria-hidden="true" className="route-progress" data-phase={phase}>
      <div className="route-progress-line">
        <PodLoader className="route-progress-pod h-5 w-5" />
      </div>
    </div>
  );
}
