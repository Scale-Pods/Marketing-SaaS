import { clsx } from "clsx";

/** A small on/off choice, used for tabs and filters. */
export function Chip({ active, onClick, children, role }: { active: boolean; onClick: () => void; children: React.ReactNode; role?: "tab" }) {
  return (
    <button
      type="button"
      role={role}
      aria-selected={role === "tab" ? active : undefined}
      aria-pressed={role === "tab" ? undefined : active}
      onClick={onClick}
      className={clsx(
        "min-h-[36px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        active ? "border-primary bg-primary/15 text-foreground" : "border-border bg-fill-tertiary text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
