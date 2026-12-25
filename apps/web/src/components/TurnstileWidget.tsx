"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, options: { sitekey: string; theme: "auto" }) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

// "explicit": we draw each widget ourselves. The automatic mode only draws what is on the page when the script first
// loads, so moving from sign-in to sign-up inside the app left the new form without a check, and it was refused.
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * Cloudflare Turnstile. Renders nothing when NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set (local development).
 * The widget adds a hidden field named "cf-turnstile-response" to the surrounding form; the server action
 * forwards it to Supabase Auth, which verifies it with Cloudflare. A token can be used once, so the widget
 * resets whenever `resetSignal` changes (e.g. after a failed submit).
 *
 * The script is added with a plain effect (not next/script): it must also load on a hard page load.
 */
export function TurnstileWidget({ resetSignal }: { resetSignal?: unknown }) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let gone = false;
    const draw = () => {
      if (gone || widget.current || !box.current || !window.turnstile) return;
      widget.current = window.turnstile.render(box.current, { sitekey: siteKey, theme: "auto" });
    };
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", draw);
    draw(); // already loaded by an earlier form
    return () => {
      gone = true;
      script.removeEventListener("load", draw);
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  const mounted = useRef(false);
  useEffect(() => {
    // Skip the first run (nothing rendered yet) and only reset when a widget actually exists.
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (widget.current) window.turnstile?.reset(widget.current);
  }, [resetSignal]);

  if (!siteKey) return null;
  return <div ref={box} />;
}
