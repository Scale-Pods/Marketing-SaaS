"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { saveApprovalStepsAction } from "@/app/(app)/settings/team/role-actions";
import type { ApprovalStep } from "./types";
import { ROLE_INFO } from "./roles";

interface Person {
  id: string;
  name: string;
  role: string;
  customRoleId: string | null;
  approves: boolean;
}

interface Props {
  saved: ApprovalStep[];
  people: Person[];
  roles: { id: string; name: string }[];
  teams: { id: string; name: string; memberIds: string[] }[];
  canManage: boolean;
  /** The plan asks for a second person, so steps can be used. */
  allowed: boolean;
}

const BUILT_IN = ["owner", "admin", "reviewer", "editor"] as const;
const MAX = 3;
const SUGGESTED = ["Editor check", "Manager check", "Final approval"];

export function ApprovalStepsView({ saved, people, roles, teams, canManage, allowed }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [steps, setSteps] = useState(saved);
  const [isPending, startTransition] = useTransition();
  const changed = JSON.stringify(steps) !== JSON.stringify(saved);
  const editable = canManage && allowed;

  /** Who the choice names, of the people who can approve. */
  function approvers(s: ApprovalStep): Person[] {
    return people.filter((p) => {
      if (!p.approves) return false;
      if (s.kind === "anyone") return true;
      if (s.kind === "role") return p.role === s.value;
      if (s.kind === "custom_role") return p.customRoleId === s.value;
      if (s.kind === "team") return teams.find((t) => t.id === s.value)?.memberIds.includes(p.id) ?? false;
      return p.id === s.value;
    });
  }

  const set = (i: number, patch: Partial<ApprovalStep>) => setSteps((all) => all.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  const move = (i: number, by: -1 | 1) =>
    setSteps((all) => {
      const next = [...all];
      [next[i], next[i + by]] = [next[i + by]!, next[i]!];
      return next;
    });

  function save(list: ApprovalStep[]) {
    startTransition(async () => {
      const res = await saveApprovalStepsAction({ steps: list });
      if (!res.ok) return notify(res.error.message, "error");
      notify(list.length ? "Approval steps saved." : "Back to a single approval.", "success");
      router.refresh();
    });
  }

  const choice = (s: ApprovalStep) => (s.kind === "anyone" ? "anyone" : `${s.kind}:${s.value}`);
  const pick = (i: number, raw: string) => {
    const [kind, value] = raw.split(":") as [ApprovalStep["kind"], string | undefined];
    set(i, { kind, value: value ?? null });
  };
  // A choice that has since been removed still shows, so it is noticed and changed.
  const known = (s: ApprovalStep) =>
    s.kind === "anyone" ||
    (s.kind === "role" && BUILT_IN.includes(s.value as (typeof BUILT_IN)[number])) ||
    (s.kind === "custom_role" && roles.some((r) => r.id === s.value)) ||
    (s.kind === "team" && teams.some((t) => t.id === s.value)) ||
    (s.kind === "user" && people.some((p) => p.id === s.value));

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-xs text-muted-foreground">
        With no steps, one person who may approve is enough, as before. Add up to three and a post passes them in order: the last one approves it. Sending a post back at any step returns it to
        the writer, and it starts again at step 1. This covers posts in{" "}
        <Link href="/review" className="underline">
          Creative Review
        </Link>
        ; blogs and Board tasks keep their single check.
      </p>

      {!allowed && (
        <p className="panel !p-3 text-xs text-muted-foreground">
          Your plan does not include approval steps.{" "}
          <Link href="/settings/billing" className="font-semibold text-primary underline">
            See plans
          </Link>
        </p>
      )}

      {steps.length === 0 && <p className="panel !p-4 text-sm text-foreground">One approval: anyone with Full access to Creative Review.</p>}

      <ol className="space-y-3">
        {steps.map((s, i) => {
          const who = approvers(s);
          return (
            <li key={i}>
              <Card className="space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-foreground">Step {i + 1}</h2>
                  {editable && (
                    <div className="flex gap-1">
                      <Button variant="ghost" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className="min-h-[34px] !px-2">
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" aria-label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)} className="min-h-[34px] !px-2">
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps((all) => all.filter((_, n) => n !== i))} className="min-h-[34px] !px-2">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs font-semibold text-foreground">
                    Name
                    <input className="input w-full font-normal" maxLength={40} disabled={!editable} value={s.name} onChange={(e) => set(i, { name: e.target.value })} />
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-foreground">
                    Who approves it
                    <select className="input w-full font-normal" disabled={!editable} value={choice(s)} onChange={(e) => pick(i, e.target.value)}>
                      {!known(s) && <option value={choice(s)}>No longer here: choose again</option>}
                      <option value="anyone">Anyone who can approve</option>
                      {teams.length > 0 && (
                        <optgroup label="A team">
                          {teams.map((t) => (
                            <option key={t.id} value={`team:${t.id}`}>
                              {t.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="A role">
                        {BUILT_IN.map((r) => (
                          <option key={r} value={`role:${r}`}>
                            {ROLE_INFO[r]!.label}
                          </option>
                        ))}
                        {roles.map((r) => (
                          <option key={r.id} value={`custom_role:${r.id}`}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="One person">
                        {people.map((p) => (
                          <option key={p.id} value={`user:${p.id}`}>
                            {p.name}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                </div>
                <p className={`text-xs ${who.length ? "text-muted-foreground" : "text-destructive"}`}>
                  {who.length
                    ? `Can approve: ${who.slice(0, 4).map((p) => p.name).join(", ")}${who.length > 4 ? ` and ${who.length - 4} more` : ""}.`
                    : "Nobody in this choice can approve. Give them Full access to Creative Review first."}
                </p>
              </Card>
            </li>
          );
        })}
      </ol>

      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          {steps.length < MAX && (
            <Button variant="ghost" onClick={() => setSteps((all) => [...all, { name: SUGGESTED[all.length]!, kind: "anyone", value: null }])} className="min-h-[40px] text-xs">
              <Plus className="h-4 w-4" /> Add a step
            </Button>
          )}
          <Button loading={isPending} disabled={!changed || steps.some((s) => !s.name.trim())} onClick={() => save(steps)} className="min-h-[40px] text-xs">
            Save
          </Button>
          {changed && <span className="text-xs text-muted-foreground">Not saved yet.</span>}
        </div>
      )}
      {!allowed && canManage && saved.length > 0 && (
        <Button variant="ghost" loading={isPending} onClick={() => save([])} className="min-h-[40px] text-xs">
          Remove the steps
        </Button>
      )}

      {editable && (
        <p className="max-w-2xl text-xs text-muted-foreground">
          Owners and admins can stand in for any step. Nobody approves their own post, and one person cannot approve two steps of the same post when someone else can.
        </p>
      )}
    </div>
  );
}
