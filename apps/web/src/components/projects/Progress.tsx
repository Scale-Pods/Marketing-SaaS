/** How far along: done out of all tasks. */
export function Progress({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--fill-tertiary)]" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${percent}%` }} />
    </div>
  );
}
