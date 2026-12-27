"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { PROJECT_STATUSES, dueInfo, projectProgress, type BoardTicket } from "@growth-os/shared";
import type { Project } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { localToday } from "@/components/board/dates";
import { Avatar } from "@/components/board/parts";
import { ProjectForm, type ProjectChoices } from "./ProjectForm";
import { Progress } from "./Progress";

export const STATUS_TONE = { active: "green", on_hold: "orange", done: "blue", archived: "grey" } as const;

interface Props extends ProjectChoices {
  projects: Project[];
  tasks: (Pick<BoardTicket, "id" | "parentId" | "status" | "dueDate" | "progress" | "estimateMinutes" | "loggedMinutes"> & { projectId: string })[];
  activeBrandId: string | null;
  canManage: boolean;
}

export function ProjectsView({ projects, tasks, activeBrandId, canManage, ...choices }: Props) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // "Today" is the reader's own day.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);

  const shown = showAll ? projects : projects.filter((p) => p.status === "active" || p.status === "on_hold");
  const hidden = projects.length - shown.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {shown.length} {shown.length === 1 ? "project" : "projects"}
          {(hidden > 0 || showAll) && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="ml-3 font-semibold text-primary underline">
              {showAll ? "Only current ones" : `Show ${hidden} finished or archived`}
            </button>
          )}
        </p>
        {canManage && (
          <Button onClick={() => setCreating(true)} className="min-h-[40px] text-xs">
            <Plus className="h-4 w-4" /> New project
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No projects yet" hint={canManage ? "Press “New project”, write the brief, then add its tasks." : "Someone with Full access to Board can make one."} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => {
            const progress = projectProgress(tasks.filter((t) => t.projectId === p.id), today ?? "");
            const lead = choices.people.find((x) => x.userId === p.lead_id);
            const due = today ? dueInfo(p.due_date, today) : null;
            return (
              <li key={p.id}>
                <Link href={`/projects/${p.id}`} className="block h-full">
                  <Card className="flex h-full flex-col gap-3 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-semibold text-foreground">{p.name}</h2>
                        <p className="truncate text-xs text-muted-foreground">{choices.brands.find((b) => b.id === p.brand_id)?.name ?? "No brand"}</p>
                      </div>
                      <Badge tone={STATUS_TONE[p.status]}>{PROJECT_STATUSES[p.status]}</Badge>
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{p.brief || "No brief yet."}</p>
                    <div className="mt-auto space-y-1.5">
                      <Progress percent={progress.percent} label={`${p.name} progress`} />
                      <p className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>
                          {progress.done} of {progress.total} done
                          {progress.overdue > 0 && <span className="text-destructive"> · {progress.overdue} overdue</span>}
                        </span>
                        <span className="flex items-center gap-2">
                          {due && p.status === "active" && <span className={due.late ? "text-destructive" : ""}>Due {due.label}</span>}
                          {lead && <Avatar person={lead} size={22} />}
                        </span>
                      </p>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {creating && <ProjectForm {...choices} project={null} activeBrandId={activeBrandId} onClose={() => setCreating(false)} onSaved={(id) => router.push(`/projects/${id}`)} />}
    </div>
  );
}
