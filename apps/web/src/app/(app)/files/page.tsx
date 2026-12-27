import { getAppContext } from "@/lib/app-context";
import { loadProjects } from "@/lib/server-only/board";
import { loadFiles } from "@/lib/server-only/files";
import { PageHeader } from "@/components/ui/PageHeader";
import { FilesView } from "@/components/files/FilesView";

export const dynamic = "force-dynamic";

export default async function FilesPage() {
  const ctx = await getAppContext();
  const [{ files, full }, projects] = await Promise.all([loadFiles(ctx), loadProjects(ctx)]);

  return (
    <>
      <PageHeader title="Team" serifWord="files" subtitle="Everything added to tasks, every version, the final files, and the pictures of your posts." />
      {full && <p role="note" className="panel !p-3 text-xs text-muted-foreground">Showing the newest files only.</p>}
      <FilesView files={files} brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))} projects={projects.map((p) => ({ id: p.id, name: p.name }))} />
    </>
  );
}
