import { ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, Equal } from "lucide-react";
import { TICKET_PRIORITIES, TICKET_TYPES, type TicketPriority, type TicketType } from "@growth-os/shared";
import type { Person } from "./types";

/** A person's picture or initials; a dash for nobody. */
export function Avatar({ person, size = 24 }: { person?: Person; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.max(9, size * 0.38) };
  if (!person) {
    return <span aria-hidden style={style} className="flex shrink-0 items-center justify-center rounded-full bg-[var(--fill-tertiary)] text-muted-foreground">–</span>;
  }
  if (person.avatar) return <img src={person.avatar} alt="" title={person.name} referrerPolicy="no-referrer" style={style} className="shrink-0 rounded-full object-cover" />;
  const initials = person.name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  return (
    <span aria-hidden title={person.name} style={style} className="flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--accent-blue)] to-[var(--accent-green)] font-semibold text-white">
      {initials}
    </span>
  );
}

const TYPE_DOT: Record<TicketType, string> = {
  task: "var(--accent-blue)",
  design: "var(--accent-green)",
  copy: "#b58ce0",
  video: "#4fc3c7",
  blog: "#d9b256",
  bug: "var(--accent-orange)",
};

export function TypeDot({ type }: { type: TicketType }) {
  return <span title={TICKET_TYPES[type]} className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: TYPE_DOT[type] }}><span className="sr-only">{TICKET_TYPES[type]}</span></span>;
}

const PRIORITY_ICON = { highest: ChevronsUp, high: ChevronUp, medium: Equal, low: ChevronDown, lowest: ChevronsDown };
const PRIORITY_COLOR: Record<TicketPriority, string> = {
  highest: "var(--accent-orange)",
  high: "var(--accent-orange)",
  medium: "var(--accent-blue)",
  low: "var(--text-muted)",
  lowest: "var(--text-muted)",
};

export function Priority({ value, label = false }: { value: TicketPriority; label?: boolean }) {
  const Icon = PRIORITY_ICON[value];
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" style={{ color: PRIORITY_COLOR[value] }} title={`${TICKET_PRIORITIES[value]} priority`}>
      <Icon aria-hidden className="h-3.5 w-3.5" />
      {label ? TICKET_PRIORITIES[value] : <span className="sr-only">{TICKET_PRIORITIES[value]} priority</span>}
    </span>
  );
}
