"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { History, MoreHorizontal, Pin, Search, X } from "lucide-react";
import { clsx } from "clsx";
import { HISTORY_RANGES, HISTORY_RANGE_LABEL, NO_FILTER, filterHistory, historyGroup, type HistoryEntry, type HistoryFilter, type HistoryRange } from "@growth-os/shared";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

export interface HistoryRow extends HistoryEntry {
  status: { label: string; tone: BadgeTone };
  /** A second line, such as the model and what it cost. */
  note?: string;
  thumb?: string | null;
}

interface Props {
  rows: HistoryRow[];
  /** What these are, such as "chats" or "videos". */
  what: string;
  current?: string | null;
  onOpen: (id: string) => void;
  /** Chats only: they can be renamed, pinned and removed. */
  onRename?: (id: string, title: string) => void;
  onPin?: (id: string, pinned: boolean) => void;
  onDelete?: (id: string) => void;
}

/** The button at the top of a screen that shows what was made before, with search, dates and order. */
export function HistoryDrawer({ rows, what, current, onOpen, onRename, onPin, onDelete }: Props) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>(NO_FILTER);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const set = (patch: Partial<HistoryFilter>) => setFilter((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const found = useMemo(() => filterHistory(rows, filter), [rows, filter]);
  const groups = found.reduce<{ name: string; rows: HistoryRow[] }[]>((all, row) => {
    const name = historyGroup(row);
    const last = all.at(-1);
    if (last?.name === name) last.rows.push(row);
    else all.push({ name, rows: [row] });
    return all;
  }, []);
  const manage = Boolean(onRename || onPin || onDelete);

  function shut() {
    setOpen(false);
    setMenu(null);
    button.current?.focus();
  }

  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 !px-4 text-xs">
        <History className="h-4 w-4" aria-hidden /> History
        {rows.length > 0 && <span className="rounded-full bg-fill-secondary px-1.5 text-[10px] tabular-nums">{rows.length}</span>}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`History of ${what}`}>
          <button type="button" aria-label="Close history" className="flex-1 bg-black/50" onClick={shut} />
          <div className="flex h-full w-[26rem] max-w-[92vw] flex-col gap-3 border-l border-border bg-[var(--bg-card)] p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">Your {what}</h2>
              <button type="button" onClick={shut} aria-label="Close" className="btn-ghost !p-2">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input autoFocus value={filter.words} onChange={(e) => set({ words: e.target.value })} placeholder={`Search ${what}`} aria-label={`Search ${what}`} className="input w-full !py-2 !pl-8 !text-xs" />
            </label>
            <div className="flex gap-2">
              <select aria-label="When" value={filter.range} onChange={(e) => set({ range: e.target.value as HistoryRange })} className="input min-w-0 flex-1 !py-1.5 !text-xs">
                {HISTORY_RANGES.map((r) => (
                  <option key={r} value={r}>
                    {HISTORY_RANGE_LABEL[r]}
                  </option>
                ))}
              </select>
              <select aria-label="Order" value={filter.oldestFirst ? "old" : "new"} onChange={(e) => set({ oldestFirst: e.target.value === "old" })} className="input min-w-0 flex-1 !py-1.5 !text-xs">
                <option value="new">Newest first</option>
                <option value="old">Oldest first</option>
              </select>
            </div>
            {filter.range === "custom" && (
              <div className="flex gap-2">
                <label className="min-w-0 flex-1 text-[10px] text-muted-foreground">
                  From
                  <input type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => set({ from: e.target.value })} className="input w-full !py-1.5 !text-xs" />
                </label>
                <label className="min-w-0 flex-1 text-[10px] text-muted-foreground">
                  To
                  <input type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => set({ to: e.target.value })} className="input w-full !py-1.5 !text-xs" />
                </label>
              </div>
            )}

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              {found.length === 0 && <p className="px-1 py-6 text-center text-xs text-muted-foreground">{rows.length === 0 ? `Nothing here yet. Your ${what} will be listed here.` : "Nothing matches. Try other words or dates."}</p>}
              {groups.map((g) => (
                <section key={g.name}>
                  <h3 className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{g.name}</h3>
                  <ul className="space-y-1">
                    {g.rows.map((row) => (
                      <li key={row.id}>
                        {renaming?.id === row.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (renaming.title.trim()) onRename?.(row.id, renaming.title.trim());
                              setRenaming(null);
                            }}
                          >
                            <input autoFocus value={renaming.title} maxLength={120} aria-label="New name" onChange={(e) => setRenaming({ id: row.id, title: e.target.value })} onBlur={() => setRenaming(null)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setRenaming(null))} className="input w-full !py-2 !text-xs" />
                          </form>
                        ) : (
                          <div className={clsx("flex items-center gap-1 rounded-xl border", current === row.id ? "border-primary/60 bg-fill-secondary" : "border-transparent hover:bg-fill-tertiary")}>
                            <button
                              type="button"
                              aria-current={current === row.id ? "true" : undefined}
                              onClick={() => {
                                shut();
                                onOpen(row.id);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2.5 p-2 text-left"
                            >
                              {row.thumb ? <img src={row.thumb} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-lg object-cover" /> : <span className="h-10 w-10 shrink-0 rounded-lg bg-fill-tertiary" />}
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1 text-xs font-medium text-foreground">
                                  {row.pinned && <Pin className="h-3 w-3 shrink-0 text-primary" aria-label="Pinned" />}
                                  <span className="truncate">{row.title}</span>
                                </span>
                                <span className="mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                                  <Badge tone={row.status.tone}>{row.status.label}</Badge>
                                  <span className="truncate">
                                    {new Date(row.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                                    {row.note ? ` · ${row.note}` : ""}
                                  </span>
                                </span>
                              </span>
                            </button>
                            {manage && (
                              <button type="button" onClick={() => setMenu(menu === row.id ? null : row.id)} aria-label={`Options for ${row.title}`} aria-expanded={menu === row.id} className="mr-1 rounded p-1.5 text-muted-foreground hover:text-foreground">
                                <MoreHorizontal className="h-4 w-4" aria-hidden />
                              </button>
                            )}
                          </div>
                        )}
                        {menu === row.id && (
                          <div className="mx-2 my-1 flex gap-1 text-xs">
                            {onPin && (
                              <button type="button" className="btn-ghost !px-3 !py-1.5" onClick={() => (onPin(row.id, !row.pinned), setMenu(null))}>
                                {row.pinned ? "Unpin" : "Pin"}
                              </button>
                            )}
                            {onRename && (
                              <button type="button" className="btn-ghost !px-3 !py-1.5" onClick={() => (setRenaming({ id: row.id, title: row.title }), setMenu(null))}>
                                Rename
                              </button>
                            )}
                            {onDelete && (
                              <button type="button" className="btn-ghost !px-3 !py-1.5 text-destructive" onClick={() => (shut(), onDelete(row.id))}>
                                Delete
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
