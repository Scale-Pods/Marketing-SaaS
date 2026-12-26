import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { YourDataView, type ExportRowView } from "@/components/settings/YourDataView";

export const dynamic = "force-dynamic";

export default async function DataSettingsPage() {
  const ctx = await getAppContext();

  // Exports are visible to owners and admins only (the database enforces it; everyone else gets an empty list).
  const exports: ExportRowView[] = [];
  if (ctx.realRole === "owner" || ctx.realRole === "admin") {
    const { data: rows, error } = await ctx.supabase
      .from("data_exports")
      .select("id, status, job_id, size_bytes, expires_at, created_at")
      .eq("org_id", ctx.org.id)
      .order("created_at", { ascending: false })
      .limit(5);
    if (error) throw new Error("Your exports could not be loaded. Please reload the page.");
    const jobIds = (rows ?? []).map((r) => r.job_id).filter((x): x is string => !!x);
    const { data: jobs } = jobIds.length
      ? await ctx.supabase.from("jobs").select("id, status, error_message, progress").in("id", jobIds)
      : { data: [] };
    const jobById = new Map((jobs ?? []).map((j) => [j.id, j]));

    for (const r of rows ?? []) {
      const job = r.job_id ? jobById.get(r.job_id) : undefined;
      const progress = (job?.progress ?? {}) as { label?: string };
      let state: ExportRowView["state"];
      if (r.status === "ready") state = "ready";
      else if (r.status === "expired") state = "expired";
      else if (job && (job.status === "failed" || job.status === "canceled")) state = "failed";
      else state = "preparing";
      exports.push({
        id: r.id,
        state,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        sizeBytes: r.size_bytes,
        label: typeof progress.label === "string" ? progress.label : null,
        error: state === "failed" ? (job?.error_message ?? "Something went wrong. Please try again.") : null,
      });
    }
  }

  return (
    <AppShell
      currentOrg={ctx.org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Your"
        serifWord="data"
        subtitle="Export a full archive of your workspace data or manage workspace deletion."
      />
      <YourDataView
        workspaceName={ctx.org.name}
        role={ctx.realRole}
        exports={exports}
        deletionScheduledFor={ctx.org.status === "suspended" && ctx.org.suspended_reason === "deletion" ? (ctx.org.deletion_scheduled_for ?? null) : null}
        deletionStarted={Boolean(ctx.org.deletion_started_at)}
      />
    </AppShell>
  );
}
