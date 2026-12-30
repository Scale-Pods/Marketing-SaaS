"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { PROJECT_STATUSES, formatDuration, projectProgress, type BoardTicket } from "@growth-os/shared";
import type { Project } from "@growth-os/db";
import { deleteProjectAction } from "@/app/(app)/projects/actions";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { localToday, shortDate } from "@/components/board/dates";
import { ClientAccess, type ProjectClient } from "./ClientAccess";
import { ProjectForm, type ProjectChoices } from "./ProjectForm";
import { STATUS_TONE } from "./ProjectsView";
import { Progress } from "./Progress";

interface Props extends ProjectChoices {
  project: Project;
  tasks: BoardTicket[];
  canManage: boolean;
  /** The workspace's clients, for an owner or admin. Null for everyone else. */
  clients: ProjectClient[] | null;
}

export function ProjectHeader({ project, tasks, canManage, clients, ...choices }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);
  const progress = projectProgress(tasks, today ?? "");

  const facts = [
    { label: "Brand", value: choices.brands.find((b) => b.id === project.brand_id)?.name ?? "No brand" },
    { label: "Lead", value: choices.people.find((p) => p.userId === project.lead_id)?.name ?? "Nobody yet" },
    { label: "Team", value: choices.teams.find((t) => t.id === project.team_id)?.name ?? "No particular team" },
    { label: "Starts", value: project.start_date ? shortDate(project.start_date) : "Not set" },
    { label: "Due", value: project.due_date ? shortDate(project.due_date) : "Not set" },
  ];
  const counts = [
    { label: "Tasks", value: progress.total },
    { label: "Done", value: progress.done },
    { label: "In review", value: progress.inReview },
    { label: "Overdue", value: progress.overdue, warn: progress.overdue > 0 },
  ];

  function remove() {
    startTransition(async () => {
      const res = await deleteProjectAction({ id: project.id });
      setDeleting(false);
      if (!res.ok) return notify(res.error.message, "error");
      notify("Project deleted. Its tasks are still on the Board.", "success");
      router.push("/projects");
    });
  }

  return (
    <>
      <PageHeader title={project.name} badge={<Badge tone={STATUS_TONE[project.status]}>{PROJECT_STATUSES[project.status]}</Badge>} />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_320px]">
        <Card className="space-y-4 p-5">
          <div>
            <h2 className="text-xs font-semibold text-foreground">Brief</h2>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{project.brief || "No brief yet."}</p>
          </div>
          {project.goals && (
            <div>
              <h2 className="text-xs font-semibold text-foreground">Goals</h2>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{project.goals}</p>
            </div>
          )}
          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
            {facts.map((f) => (
              <div key={f.label}>
                <dt className="font-semibold text-foreground">{f.label}</dt>
                <dd className="mt-0.5 text-muted-foreground">{f.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card className="space-y-3 p-5">
          <p className="text-2xl font-semibold text-foreground">
            {progress.percent}% <span className="text-xs font-normal text-muted-foreground">done</span>
          </p>
          <Progress percent={progress.percent} label="Project progress" />
          {(progress.estimateMinutes > 0 || progress.loggedMinutes > 0) && (
            <p className="text-xs text-muted-foreground">
              {formatDuration(progress.loggedMinutes)} logged
              {progress.estimateMinutes > 0 && ` of ${formatDuration(progress.estimateMinutes)} estimated`}
            </p>
          )}
          <dl className="grid grid-cols-4 gap-2 text-center">
            {counts.map((c) => (
              <div key={c.label} className="panel !p-2">
                <dd className={`text-lg font-semibold ${c.warn ? "text-destructive" : "text-foreground"}`}>{c.value}</dd>
                <dt className="text-[10px] text-muted-foreground">{c.label}</dt>
              </div>
            ))}
          </dl>
          {clients && <ClientAccess projectId={project.id} projectName={project.name} clients={clients} />}
          {canManage && (
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setEditing(true)} className="min-h-[36px] text-xs">
                <Pencil className="h-3.5 w-3.5" /> Change
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(true)} className="min-h-[36px] text-xs text-destructive">
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            </div>
          )}
        </Card>
      </div>

      {editing && (
        <ProjectForm
          {...choices}
          project={project}
          activeBrandId={project.brand_id}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            notify("Project saved.", "success");
            router.refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title={`Delete “${project.name}”?`}
        message="The brief and goals go. Its tasks stay on the Board, without a project."
        confirmLabel="Delete project"
        destructive
        busy={isPending}
        onConfirm={remove}
        onCancel={() => setDeleting(false)}
      />
    </>
  );
}
