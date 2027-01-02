"use client";

import { useState } from "react";
import { MessageSquarePlus, MoreHorizontal, Pin, Search } from "lucide-react";
import { clsx } from "clsx";
import { HISTORY_RANGES, HISTORY_RANGE_LABEL, NO_FILTER, filterHistory, type HistoryRange } from "@growth-os/shared";
import type { ChatSummary } from "./types";

interface Props {
  chats: ChatSummary[];
  projects: { id: string; name: string }[];
  current: string | null;
  onOpen(id: string): void;
  onNew(): void;
  onPin(chat: ChatSummary): void;
  onRename(chat: ChatSummary, title: string): void;
  onMove(chat: ChatSummary, projectId: string | null): void;
  onDelete(chat: ChatSummary): void;
}

/** New chat, search, then pinned, each project's chats, and the rest, newest first. */
export function ChatList({ chats, projects, current, onOpen, onNew, onPin, onRename, onMove, onDelete }: Props) {
  const [search, setSearch] = useState("");
  const [range, setRange] = useState<HistoryRange>("any");
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);

  const words = search.trim().toLowerCase();
  // by name and by when it was last used; the order stays newest first, pinned on top
  const found = filterHistory(chats.map((c) => ({ ...c, at: c.lastMessageAt })), { ...NO_FILTER, words: search, range });
  const groups = [
    { name: "Pinned", chats: found.filter((c) => c.pinned) },
    ...projects.map((p) => ({ name: p.name, chats: found.filter((c) => !c.pinned && c.projectId === p.id) })),
    { name: "Recent", chats: found.filter((c) => !c.pinned && !projects.some((p) => p.id === c.projectId)) },
  ].filter((g) => g.chats.length);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <button type="button" onClick={onNew} className="btn-primary w-full !py-2 text-xs">
        <MessageSquarePlus className="h-4 w-4" aria-hidden /> New chat
      </button>
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="input !py-1.5 !pl-8 !text-xs" />
      </label>
      <select aria-label="When" value={range} onChange={(e) => setRange(e.target.value as HistoryRange)} className="input !min-h-[32px] !py-1 !text-xs">
        {HISTORY_RANGES.filter((r) => r !== "custom").map((r) => (
          <option key={r} value={r}>
            {HISTORY_RANGE_LABEL[r]}
          </option>
        ))}
      </select>
      <nav aria-label="Your chats" className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {!groups.length && <p className="px-1 py-2 text-xs text-muted-foreground">{words || range !== "any" ? "No chat matches that name and time." : "Your chats will be listed here. Only you can see them."}</p>}
        {groups.map((g) => (
          <section key={g.name}>
            <h2 className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{g.name}</h2>
            <ul>
              {g.chats.map((c) => (
                <li key={c.id}>
                  {renaming?.id === c.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (renaming.title.trim()) onRename(c, renaming.title.trim());
                        setRenaming(null);
                      }}
                    >
                      <input
                        autoFocus
                        value={renaming.title}
                        maxLength={120}
                        aria-label="Name of the chat"
                        onChange={(e) => setRenaming({ id: c.id, title: e.target.value })}
                        onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                        onBlur={() => setRenaming(null)}
                        className="input !py-1.5 !text-xs"
                      />
                    </form>
                  ) : (
                    <div className={clsx("group flex items-center gap-1 rounded-lg", current === c.id ? "bg-fill-secondary" : "hover:bg-fill-tertiary")}>
                      <button type="button" onClick={() => onOpen(c.id)} aria-current={current === c.id} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-xs text-foreground">
                        {c.pinned && <Pin className="mr-1 inline h-3 w-3 text-primary" aria-hidden />}
                        {c.title}
                      </button>
                      <button type="button" onClick={() => setMenu(menu === c.id ? null : c.id)} aria-label={`Options for ${c.title}`} aria-expanded={menu === c.id} className="mr-1 rounded p-1 text-muted-foreground hover:text-foreground">
                        <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                  )}
                  {menu === c.id && (
                    <div className="mx-2 my-1 space-y-1 rounded-lg border border-border p-2 text-xs">
                      <button type="button" className="block w-full rounded px-1 py-1 text-left hover:bg-fill-tertiary" onClick={() => (onPin(c), setMenu(null))}>
                        {c.pinned ? "Unpin" : "Pin"}
                      </button>
                      <button type="button" className="block w-full rounded px-1 py-1 text-left hover:bg-fill-tertiary" onClick={() => (setRenaming({ id: c.id, title: c.title }), setMenu(null))}>
                        Rename
                      </button>
                      {projects.length > 0 && (
                        <select aria-label="Project of the chat" value={c.projectId ?? ""} onChange={(e) => (onMove(c, e.target.value || null), setMenu(null))} className="input !py-1 !text-xs">
                          <option value="">No project</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <button type="button" className="block w-full rounded px-1 py-1 text-left text-red-400 hover:bg-fill-tertiary" onClick={() => (onDelete(c), setMenu(null))}>
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </div>
  );
}
