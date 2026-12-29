"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { BellRing, CornerUpLeft, type LucideIcon } from "lucide-react";
import { format, parseISO } from "date-fns";
import { OVERDUE_REPEATS, OVERDUE_REPEAT_LABELS, SEND_BACK_DUE_DAYS, sendBackDueLabel, type TaskRules } from "@growth-os/shared";
import { saveTaskRulesAction } from "@/app/(app)/task-rules/actions";
import { Panel } from "@/components/ui/Panel";
import { useToast } from "@/components/ui/Toast";

export interface RuleRun {
  id: string;
  rule: string;
  day: string;
  number: number;
  title: string;
  madeNumber: number | null;
  person: string | null;
}

function Rule({ icon: Icon, name, what, on, disabled, onToggle, note, children }: {
  icon: LucideIcon;
  name: string;
  what: string;
  on: boolean;
  disabled: boolean;
  onToggle(): void;
  note: string;
  children?: React.ReactNode;
}) {
  return (
    <Panel className="space-y-3">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">{name}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{what}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={name}
          disabled={disabled}
          onClick={onToggle}
          className={`min-h-[36px] w-14 shrink-0 rounded-lg text-xs font-semibold disabled:opacity-50 ${on ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "border border-border text-muted-foreground"}`}
        >
          {on ? "On" : "Off"}
        </button>
      </div>
      {on && children && <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3 text-xs text-foreground">{children}</div>}
      <p className="text-[11px] text-muted-foreground">{note}</p>
    </Panel>
  );
}

export function TaskRulesView({ rules, canManage, runs }: { rules: TaskRules; canManage: boolean; runs: RuleRun[] }) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [current, setCurrent] = useState(rules);
  const disabled = !canManage || isPending;

  // Each change is saved as it is made; a refused one is put back.
  const save = (change: Partial<TaskRules>) => {
    const before = current;
    const next = { ...current, ...change };
    setCurrent(next);
    startTransition(async () => {
      const res = await saveTaskRulesAction({ rules: next });
      if (res.ok) return notify("Saved", "success");
      setCurrent(before);
      notify(res.error.message, "error");
    });
  };

  return (
    <div className="space-y-4">
      {!canManage && <p role="note" className="panel !p-3 text-xs text-muted-foreground">Only someone with full access to the Board can change these.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Rule
          icon={BellRing}
          name="Remind about overdue tasks"
          what="When a due date passes, the person doing the task is told."
          on={current.overdueOn}
          disabled={disabled}
          onToggle={() => save({ overdueOn: !current.overdueOn })}
          note="Sent around 10 in the morning, India time, as one message per person. Tasks on hold are left alone."
        >
          <label className="flex items-center gap-2">
            Remind
            <select className="input !w-auto !py-1.5 !text-xs" disabled={disabled} value={current.overdueRepeatDays} onChange={(e) => save({ overdueRepeatDays: Number(e.target.value) as TaskRules["overdueRepeatDays"] })}>
              {OVERDUE_REPEATS.map((d) => <option key={d} value={d}>{OVERDUE_REPEAT_LABELS[d]}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" disabled={disabled} checked={current.overdueTellLeads} onChange={(e) => save({ overdueTellLeads: e.target.checked })} />
            Also tell the checker and the project lead
          </label>
        </Rule>
        <Rule
          icon={CornerUpLeft}
          name="Add a subtask when work is sent back"
          what="The checker’s note becomes a “Fix” subtask for the person doing the task."
          on={current.sendbackOn}
          disabled={disabled}
          onToggle={() => save({ sendbackOn: !current.sendbackOn })}
          note="The subtask is marked done when the task is accepted. A subtask that is sent back does not get one of its own."
        >
          <label className="flex items-center gap-2">
            Due
            <select className="input !w-auto !py-1.5 !text-xs" disabled={disabled} value={current.sendbackDueDays} onChange={(e) => save({ sendbackDueDays: Number(e.target.value) })}>
              {[...new Set([...SEND_BACK_DUE_DAYS, current.sendbackDueDays])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{sendBackDueLabel(d)}</option>)}
            </select>
          </label>
        </Rule>
      </div>

      <Panel>
        <h2 className="text-sm font-semibold text-foreground">What the rules have done</h2>
        {runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing yet. Turn a rule on and what it does will be listed here.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {runs.map((r) => (
              <li key={r.id}>
                <Link href={`/board?ticket=${r.number}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-xs hover:text-primary">
                  <span className="min-w-0 break-words">
                    {r.rule === "overdue"
                      ? `Reminded ${r.person ?? "someone"} about T-${r.number} ${r.title}`
                      : `Added ${r.madeNumber ? `T-${r.madeNumber}` : "a subtask"} to T-${r.number} ${r.title}${r.person ? ` for ${r.person}` : ""}`}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{format(parseISO(r.day), "d MMM yyyy")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
