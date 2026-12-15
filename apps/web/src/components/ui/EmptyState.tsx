import React from "react";
import { clsx } from "clsx";

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={clsx(
        "card p-10 flex flex-col items-center text-center gap-2",
        className
      )}
    >
      {icon && <div className="text-muted-foreground mb-1">{icon}</div>}
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {hint && <p className="text-sm text-muted-foreground max-w-sm">{hint}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
