"use client";

import { useState, useTransition } from "react";
import { PROJECT_STATUSES, type ProjectStatus } from "@growth-os/shared";
import type { Project } from "@growth-os/db";
import { saveProjectAction } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { Person } from "@/components/board/types";

export interface ProjectChoices {
  brands: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  people: Person[];
}

interface Props extends ProjectChoices {
  /** null makes a new one. */
  project: Project | null;
  activeBrandId: string | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}

export function ProjectForm({ project, brands, teams, people, activeBrandId, onClose, onSaved }: Props) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: project?.name ?? "",
    brandId: project?.brand_id ?? activeBrandId ?? brands[0]?.id ?? "",
    brief: project?.brief ?? "",
    goals: project?.goals ?? "",
    status: (project?.status ?? "active") as ProjectStatus,
    leadId: project?.lead_id ?? "",
    teamId: project?.team_id ?? "",
    startDate: project?.start_date ?? "",
    dueDate: project?.due_date ?? "",
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      setError(null);
      const res = await saveProjectAction({
        project: {
          ...form,
          id: project?.id ?? null,
          brandId: form.brandId || null,
          leadId: form.leadId || null,
          teamId: form.teamId || null,
          startDate: form.startDate || null,
          dueDate: form.dueDate || null,
        },
      });
      if (res.ok) onSaved(res.data.id);
      else setError(res.error.message);
    });
  };

  const field = "block space-y-1.5";
  const input = "input !text-sm";
  return (
    <Modal open onClose={() => !isPending && onClose()} title={project ? "Change project" : "New project"} size="lg">
      <form className="space-y-4" onSubmit={save}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={field}>
            <span className="label">Project name</span>
            <input className={input} required maxLength={80} autoFocus value={form.name} onChange={set("name")} placeholder="e.g. Diwali campaign" />
          </label>
          <label className={field}>
            <span className="label">Brand (client)</span>
            <select className={input} required value={form.brandId} onChange={set("brandId")}>
              {!form.brandId && <option value="">Choose a brand</option>}
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className={field}>
          <span className="label">Brief</span>
          <textarea className={input} rows={4} maxLength={5000} value={form.brief} onChange={set("brief")} placeholder="What is being made, for whom, and anything that must be in it." />
        </label>
        <label className={field}>
          <span className="label">Goals (optional)</span>
          <textarea className={input} rows={2} maxLength={2000} value={form.goals} onChange={set("goals")} placeholder="How you will know it worked." />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={field}>
            <span className="label">Lead</span>
            <select className={input} value={form.leadId} onChange={set("leadId")}>
              <option value="">Nobody yet</option>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className={field}>
            <span className="label">Team</span>
            <select className={input} value={form.teamId} onChange={set("teamId")}>
              <option value="">No particular team</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className={field}>
            <span className="label">Starts (optional)</span>
            <input type="date" className={input} value={form.startDate} onChange={set("startDate")} />
          </label>
          <label className={field}>
            <span className="label">Due (optional)</span>
            <input type="date" className={input} min={form.startDate || undefined} value={form.dueDate} onChange={set("dueDate")} />
          </label>
          {project && (
            <label className={field}>
              <span className="label">State</span>
              <select className={input} value={form.status} onChange={set("status")}>
                {Object.entries(PROJECT_STATUSES).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={isPending} onClick={onClose} className="min-h-[40px] text-xs">
            Cancel
          </Button>
          <Button type="submit" loading={isPending} disabled={!form.name.trim() || !form.brandId} className="min-h-[40px] text-xs">
            {project ? "Save project" : "Create project"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
