import React from "react";
import { clsx } from "clsx";
import { CountUp } from "./CountUp";

interface MetricTileProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  accent?: "green" | "blue" | "orange";
  subtext?: string;
}

const ACCENT_COLOR = {
  green: "var(--accent-green)",
  blue: "var(--accent-blue)",
  orange: "var(--accent-orange)",
} as const;

/** Small metric tile: accent icon and label on one line, then the number. The soft glow behind it takes the accent. */
export function MetricTile({
  label,
  value,
  icon,
  accent = "green",
  subtext,
  className,
  ...props
}: MetricTileProps) {
  const accentColor = ACCENT_COLOR[accent];

  return (
    <div
      className={clsx("card metric-tile p-4 md:p-5", className)}
      style={{ "--tile-accent": accentColor } as React.CSSProperties}
      {...props}
    >
      <div className="relative z-[1] flex items-center gap-2 mb-2">
        {icon && (
          <span className="flex items-center [&>svg]:h-[15px] [&>svg]:w-[15px]" style={{ color: accentColor }}>
            {icon}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>

      <div className="relative z-[1] text-2xl md:text-3xl font-light tabular-nums tracking-tightest text-foreground">
        <CountUp value={value} />
      </div>
      {subtext && (
        <div className="relative z-[1] mt-1 text-[11px] text-muted-foreground">{subtext}</div>
      )}
    </div>
  );
}
