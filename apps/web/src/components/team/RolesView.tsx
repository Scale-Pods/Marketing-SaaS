"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ACCESS_FEATURES, ACCESS_GROUPS, ROLE_TEMPLATES, offeredLevels, roleSummary, shownLevel, type AccessLevelName } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { deleteRoleAction, saveRoleAction } from "@/app/(app)/settings/team/role-actions";
import type { CustomRole } from "./types";

const LEVEL_LABEL: Record<AccessLevelName, string> = { none: "None", view: "View", edit: "Edit", full: "Full" };

interface Draft {
  id: string | null;
  name: string;
  description: string;
  levels: Record<string, AccessLevelName>;
}

const blank: Draft = { id: null, name: "", description: "", levels: {} };

/** A custom role never manages people: the database refuses it, so it is not offered. */
const offered = (key: string, levels: AccessLevelName[]) => (key === "team" ? levels.filter((l) => l === "none" || l === "view") : levels);

export function RolesView({ roles, used, canManage, allowed }: { roles: CustomRole[]; used: Record<string, number>; canManage: boolean; allowed: boolean }) {
  const router = useRouter();
  const { notify } = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<CustomRole | null>(null);
  const [isPending, startTransition] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    startTransition(async () => {
      const res = await saveRoleAction(draft);
      if (!res.ok) return notify(res.error.message, "error");
      notify("Role saved.", "success");
      setDraft(null);
      router.refresh();
    });
  }

  function remove() {
    if (!removing) return;
    startTransition(async () => {
      const res = await deleteRoleAction({ id: removing.id });
      setRemoving(null);
      if (!res.ok) return notify(res.error.message, "error");
      notify(res.data.withdrawn ? `Role deleted. ${res.data.withdrawn} unanswered invitation(s) withdrawn.` : "Role deleted.", "success");
      router.refresh();
    });
  }

  const count = (id: string) => used[id] ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-xs text-muted-foreground">
          Owner, Admin, Editor, Reviewer and Viewer are built in. Make your own for the way your team works, then give it to people on the People tab or when you invite them.
        </p>
        {canManage && allowed && (
          <Button onClick={() => setDraft(blank)} className="min-h-[40px] text-xs">
            <Plus className="h-4 w-4" /> New role
          </Button>
        )}
      </div>

      {canManage && !allowed && (
        <p className="panel !p-3 text-xs text-muted-foreground">
          Your plan does not include custom roles.{" "}
          <Link href="/settings/billing" className="font-semibold text-primary underline">
            See plans
          </Link>
        </p>
      )}

      {roles.length === 0 ? (
        <EmptyState title="No roles of your own yet" hint={canManage && allowed ? "Press “New role” and start from a ready-made one, such as Writer or Designer." : "An owner or admin can make them."} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {roles.map((r) => (
            <li key={r.id}>
              <Card className="h-full space-y-2 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold text-foreground">{r.name}</h2>
                    <p className="text-xs text-muted-foreground">
                      {count(r.id)} {count(r.id) === 1 ? "person" : "people"}
                      {r.description && ` · ${r.description}`}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 gap-1">
                      {allowed && (
                        <Button variant="ghost" aria-label={`Edit ${r.name}`} onClick={() => setDraft({ ...r })} className="min-h-[36px] !px-2.5">
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                      <Button variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setRemoving(r)} className="min-h-[36px] !px-2.5">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
                <p className="text-xs text-foreground">{roleSummary(r.levels)}</p>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Modal open={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? "Change role" : "New role"} size="lg">
        {draft && (
          <form onSubmit={save} className="space-y-4">
            {!draft.id && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-foreground">Start from</p>
                <div className="flex flex-wrap gap-2">
                  {ROLE_TEMPLATES.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      aria-pressed={draft.name === t.name}
                      onClick={() => setDraft({ id: null, name: t.name, description: t.description, levels: { ...t.levels } })}
                      className={`panel min-h-[36px] !rounded-full !px-3 !py-1.5 text-xs font-medium ${draft.name === t.name ? "!bg-primary/15 text-foreground ring-1 ring-primary/70" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                Name
                <input required maxLength={40} className="input w-full font-normal" placeholder="e.g. Writer" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                What they do (optional)
                <input maxLength={200} className="input w-full font-normal" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </label>
            </div>
            <p className="panel !p-3 text-xs text-foreground">{roleSummary(draft.levels)}</p>

            <div className="max-h-[40vh] space-y-3 overflow-y-auto pr-1">
              {ACCESS_GROUPS.map((group) => (
                <div key={group} className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{group}</p>
                  {ACCESS_FEATURES.filter((f) => f.group === group).map((f) => {
                    const level = shownLevel(draft.levels[f.key] ?? "none", f);
                    return (
                      <div key={f.key} className="panel flex flex-wrap items-center justify-between gap-2 !p-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-foreground">{f.label}</p>
                          <p className="text-[11px] text-muted-foreground">{level === "none" ? "Cannot open it" : f.levels[level]}</p>
                        </div>
                        <div className="flex shrink-0 gap-1" role="group" aria-label={`${f.label} access`}>
                          {offered(f.key, offeredLevels(f)).map((option) => (
                            <button
                              key={option}
                              type="button"
                              aria-pressed={level === option}
                              onClick={() => setDraft({ ...draft, levels: { ...draft.levels, [f.key]: option } })}
                              className={`min-h-[30px] rounded-lg px-2 text-[11px] font-semibold ${level === option ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "text-muted-foreground hover:bg-fill-tertiary"}`}
                            >
                              {LEVEL_LABEL[option]}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {draft.id && count(draft.id) > 0 && (
              <p className="text-xs text-muted-foreground">
                Saving changes the access of all {count(draft.id)} {count(draft.id) === 1 ? "person" : "people"} with this role, and replaces any one-off changes made to them.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDraft(null)} className="text-xs">
                Cancel
              </Button>
              <Button type="submit" loading={isPending} className="text-xs">
                Save role
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        title={`Delete the role “${removing?.name ?? ""}”?`}
        message="People who have it keep the access they have now. Invitations to this role that nobody has accepted yet are withdrawn."
        confirmLabel="Delete role"
        destructive
        busy={isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
    </div>
  );
}
