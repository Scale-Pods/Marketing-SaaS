import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { fileType, type ClientTask } from "@growth-os/shared";
import { createClient } from "@/lib/supabase/server";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { TaskView } from "@/components/client/TaskView";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ClientTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("client_task", { p_ticket: id });
  // not shared with them reads the same as not there
  if (error?.code === "P0002") notFound();
  if (error || !data) throw new Error(`Could not load this work: ${error?.message ?? "nothing came back"}`);
  const task = data as ClientTask;

  // The workspace comes from the database's answer, and only the files it listed are signed.
  const urls = await signMediaPaths(task.orgId, task.versions.flatMap((v) => v.files.map((f) => f.path)));
  const view = {
    ...task,
    versions: task.versions.map((v) => ({
      ...v,
      files: v.files.map((f) => ({ id: f.id, name: f.name, type: fileType(f.contentType), view: urls[f.path] ?? null, download: `/api/client/files?id=${f.id}` })),
    })),
  };

  return (
    <>
      <Link href="/client" className="btn-ghost inline-flex min-h-[36px] w-fit items-center gap-1 text-xs">
        <ChevronLeft className="h-4 w-4" /> All your work
      </Link>
      <TaskView task={view} />
    </>
  );
}
