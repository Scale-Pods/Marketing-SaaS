import Link from "next/link";
import { CLIENT_STAGES, CLIENT_STAGE_ORDER, type ClientWorkspace } from "@growth-os/shared";
import { createClient } from "@/lib/supabase/server";
import { BriefButton } from "@/components/client/BriefButton";
import { StageBadge } from "@/components/client/StageBadge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";

export default async function ClientHomePage() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("client_home");
  if (error) throw new Error(`Could not load your projects: ${error.message}`);
  const workspaces = (data ?? []) as ClientWorkspace[];

  if (workspaces.length === 0) {
    return <EmptyState title="Nothing is shared with you" hint="If someone invited you, open the link they sent. It works only for the email address it was sent to." />;
  }

  return (
    <>
      {workspaces.map((w) => (
        <section key={w.orgId} className="space-y-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tighter text-foreground">{w.orgName}</h1>
            <p className="text-sm text-muted-foreground">Hello {w.clientName}. This is the work shared with you.</p>
          </div>
          {w.projects.length === 0 && <EmptyState title="No project is shared with you right now" />}
          {w.projects.map((p) => (
            <Card key={p.id} className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-foreground">{p.name}</h2>
                <BriefButton projectId={p.id} projectName={p.name} />
              </div>
              {p.tasks.length === 0 ? (
                <p className="text-sm text-muted-foreground">No work in this project yet.</p>
              ) : (
                CLIENT_STAGE_ORDER.map((stage) => {
                  const tasks = p.tasks.filter((t) => t.stage === stage);
                  if (!tasks.length) return null;
                  return (
                    <div key={stage}>
                      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {CLIENT_STAGES[stage]} ({tasks.length})
                      </h3>
                      <ul className="space-y-1.5">
                        {tasks.map((t) => (
                          <li key={t.id}>
                            <Link href={`/client/task/${t.id}`} className="panel flex flex-wrap items-center gap-2 !p-3 text-sm text-foreground hover:bg-[var(--fill-secondary)]">
                              <span className="min-w-0 flex-1 break-words">{t.title}</span>
                              {t.mine && <span className="text-[11px] text-muted-foreground">Your request</span>}
                              {t.dueDate && <span className="text-[11px] text-muted-foreground">Due {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${t.dueDate}T00:00:00Z`))}</span>}
                              <StageBadge stage={t.stage} />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })
              )}
            </Card>
          ))}
        </section>
      ))}
    </>
  );
}
