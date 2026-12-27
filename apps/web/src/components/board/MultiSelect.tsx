"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

/** A filter where several can be ticked. Closes on Escape or a press elsewhere. */
export function MultiSelect({ label, options, value, onChange }: { label: string; options: { id: string; name: string }[]; value: string[]; onChange: (next: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // A filter near the right edge of a narrow screen opens leftwards far enough to fit.
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    el.style.left = "0px";
    const over = el.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
    if (over > 0) el.style.left = `${-over}px`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const chosen = options.filter((o) => value.includes(o.id));
  const text = chosen.length === 0 ? label : chosen.length === 1 ? chosen[0]!.name : `${label}: ${chosen.length}`;
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} aria-label={`Filter by ${label.toLowerCase()}`} onClick={() => setOpen((v) => !v)} className={`input flex !w-auto items-center gap-1.5 !py-1.5 !text-xs ${chosen.length ? "font-semibold" : ""}`}>
        <span className="max-w-[160px] truncate">{text}</span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      {open && (
        <div ref={list} role="group" aria-label={label} className="absolute left-0 top-full z-30 mt-1 max-h-64 min-w-[190px] overflow-y-auto rounded-xl border border-border bg-[var(--bg-layer3)] p-1.5 shadow-xl">
          {options.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs text-foreground hover:bg-[var(--fill-secondary)]">
              <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))} />
              {o.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
