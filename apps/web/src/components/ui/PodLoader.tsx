import { clsx } from "clsx";
import { POD, podRing, type PodDot } from "@/lib/pod-logo";

const INNER = podRing(POD.inner);
const OUTER = podRing(POD.outer);

function Ring({ dots, className }: { dots: PodDot[]; className: string }) {
  return (
    <g className={className}>
      {dots.map((d, i) => (
        <circle
          key={i}
          className="pod-dot"
          cx={d.x}
          cy={d.y}
          r={POD.dot}
          style={{ "--i": i, "--turn": i / dots.length, "--x": `${d.x}px`, "--y": `${d.y}px` } as React.CSSProperties}
        />
      ))}
    </g>
  );
}

/** The ScalePods logo as a loader: its two rings turn against each other. With `intro`, the dots first fly in to form it. */
export function PodLoader({ className = "h-14 w-14", intro = false }: { className?: string; intro?: boolean }) {
  return (
    <svg viewBox="-105 -105 210 210" aria-hidden="true" className={clsx("pod-loader overflow-visible", intro && "pod-intro", className)}>
      <Ring dots={OUTER} className="pod-ring pod-ring-outer" />
      <Ring dots={INNER} className="pod-ring pod-ring-inner" />
      <circle className="pod-core" r={POD.core} />
    </svg>
  );
}
