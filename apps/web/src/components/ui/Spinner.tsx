import { clsx } from "clsx";
import { podRing } from "@/lib/pod-logo";

const DOTS = podRing({ count: 8, radius: 9.2, start: -90 });

/** The logo's inner ring, for buttons and other small waits. Takes the text colour around it. */
export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="-12 -12 24 24" aria-hidden="true" fill="currentColor" className={clsx("pod-spinner shrink-0", className)}>
      <circle r={3.4} />
      {DOTS.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={2.3} style={{ "--i": i } as React.CSSProperties} />
      ))}
    </svg>
  );
}
