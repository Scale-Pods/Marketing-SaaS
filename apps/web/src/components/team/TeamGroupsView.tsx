"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { deleteTeamAction, saveTeamAction } from "@/app/(app)/settings/team/role-actions";
import type { TeamGroup } from "./types";
import { initials } from "./roles";

interface Person {
  id: string;
  name: string;
  email: string;
}

interface Draft {
  id: string | null;
  name: string;
  description: string;
  members: string[];
}

export function TeamGroupsView({ groups, people, canManage }: { groups: TeamGroup[]; people: Person[]; canManage: boolean }) {
  const router = useRouter();
  const { notify } = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<TeamGroup | null>(null);
  const [isPending, startTransition] = useTransition();
  const byId = new Map(people.map((p) => [p.id, p]));

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    startTransition(async () => {
      const res = await saveTeamAction(draft);
      if (!res.ok) return notify(res.error.message, "error");
      notify("Team saved.", "success");
      setDraft(null);
      router.refresh();
    });
  }

  function remove() {
    if (!removing) return;
    startTransition(async () => {
      const res = await deleteTeamAction({ id: removing.id });
      setRemoving(null);
      if (!res.ok) return notify(res.error.message, "error");
      notify("Team deleted.", "success");
      router.refresh();
    });
  }

  const toggle = (id: string) => setDraft((d) => d && { ...d, members: d.members.includes(id) ? d.members.filter((m) => m !== id) : [...d.members, id] });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-xs text-muted-foreground">
          A team is a group of people, not a role: it changes nothing about what they can reach. The{" "}
          <Link href="/board" className="underline">
            Board
          </Link>{" "}
          can show one team’s tasks.
        </p>
        {canManage && (
          <Button onClick={() => setDraft({ id: null, name: "", description: "", members: [] })} className="min-h-[40px] text-xs">
            <Plus className="h-4 w-4" /> New team
          </Button>
        )}
      </div>

      {groups.length === 0 ? (
        <EmptyState title="No teams yet" hint={canManage ? "Press “New team”, for example Editors or Designers." : "An owner or admin can make them."} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {groups.map((g) => (
            <li key={g.id}>
              <Card className="h-full space-y-3 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold text-foreground">{g.name}</h2>
                    <p className="text-xs text-muted-foreground">
                      {g.memberIds.length} {g.memberIds.length === 1 ? "person" : "people"}
                      {g.description && ` · ${g.description}`}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" aria-label={`Edit ${g.name}`} onClick={() => setDraft({ id: g.id, name: g.name, description: g.description, members: g.memberIds })} className="min-h-[36px] !px-2.5">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" aria-label={`Delete ${g.name}`} onClick={() => setRemoving(g)} className="min-h-[36px] !px-2.5">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
                <ul className="flex flex-wrap gap-2">
                  {g.memberIds.map((id) => {
                    const p = byId.get(id);
                    return (
                      <li key={id} className="panel flex items-center gap-2 !rounded-full !py-1 !pl-1 !pr-3 text-xs text-foreground">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">{initials(p?.name ?? "", p?.email ?? "")}</span>
                        {p?.name ?? "Member"}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Modal open={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? "Change team" : "New team"} size="md">
        {draft && (
          <form onSubmit={save} className="space-y-4">
            <label className="block space-y-1.5 text-xs font-semibold text-foreground">
              Name
              <input required maxLength={40} autoFocus className="input w-full font-normal" placeholder="e.g. Editors" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="block space-y-1.5 text-xs font-semibold text-foreground">
              What they do (optional)
              <input maxLength={200} className="input w-full font-normal" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-xs font-semibold text-foreground">People</legend>
              <div className="max-h-[36vh] space-y-1.5 overflow-y-auto pr-1">
                {people.map((p) => (
                  <label key={p.id} className="panel flex cursor-pointer items-center gap-3 !p-2.5">
                    <input type="checkbox" className="accent-primary" checked={draft.members.includes(p.id)} onChange={() => toggle(p.id)} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-foreground">{p.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{p.email}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDraft(null)} className="text-xs">
                Cancel
              </Button>
              <Button type="submit" loading={isPending} className="text-xs">
                Save team
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        title={`Delete the team “${removing?.name ?? ""}”?`}
        message="The people stay in the workspace with the same access."
        confirmLabel="Delete team"
        destructive
        busy={isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
    </div>
  );
}
