"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/lib/client/motion";

const MS = 900;
// the first drawing on the server has no layout to wait for
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** One whole number with optional text around it ("1,240", "38%"). Anything else is shown as it is. */
const WHOLE = /^(\D*)(\d{1,3}(?:,\d{3})+|\d+)(\D*)$/;

/** Counts up to the number the first time it is shown, and from the old number to the new one when it changes. */
export function CountUp({ value }: { value: string | number }) {
  const text = String(value);
  const match = WHOLE.exec(text);
  const target = match ? Number(match[2]!.replaceAll(",", "")) : null;
  const from = useRef(0);
  const [shown, setShown] = useState(target);

  useBeforePaint(() => {
    const start = from.current;
    if (target === null || target === start || prefersReducedMotion()) {
      from.current = target ?? 0;
      setShown(target);
      return;
    }
    setShown(start);
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, (now - began) / MS));
      const at = Math.round(start + (target - start) * (1 - (1 - t) ** 4));
      from.current = at;
      setShown(at);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);

  if (!match || shown === null) return <>{text}</>;
  if (shown === target) return <>{text}</>;
  return <>{`${match[1]}${match[2]!.includes(",") ? shown.toLocaleString("en-US") : shown}${match[3]}`}</>;
}
