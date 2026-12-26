"use client";

import { useEffect } from "react";

/** Tells the card under the cursor where the cursor is, so its soft light can follow (see .card::after). One listener for the whole page. */
export function PointerGlow() {
  useEffect(() => {
    if (!window.matchMedia("(hover: hover)").matches) return;
    let frame = 0;
    let latest: PointerEvent;
    const onMove = (e: PointerEvent) => {
      latest = e;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        const card = (latest.target as Element | null)?.closest?.<HTMLElement>(".card");
        if (!card) return;
        const box = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${latest.clientX - box.left}px`);
        card.style.setProperty("--my", `${latest.clientY - box.top}px`);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);
  return null;
}
