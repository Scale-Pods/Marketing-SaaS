"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Download, RotateCcw, Trash2, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { DELETION_GRACE_DAYS, EXPORT_RETENTION_DAYS } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { cancelDeletionAction, requestDeletionAction, requestExportAction } from "@/app/(app)/settings/data/actions";

export interface ExportRowView {
  id: string;
  /** Where the export is: waiting or being built, built and downloadable, failed (read `error`), or gone after 7 days. */
  state: "preparing" | "ready" | "failed" | "expired";
  createdAt: string;
  expiresAt: string | null;
  sizeBytes: number | null;
  /** What the worker is doing right now, while it prepares. */
  label: string | null;
  error: string | null;
}

interface YourDataViewProps {
  workspaceName: string;
  role: string;
  exports: ExportRowView[];
  /** Set while the workspace is waiting to be deleted. */
  deletionScheduledFor: string | null;
  /** True once the files are being deleted: too late to cancel. */
  deletionStarted: boolean;
}

/** "10 Jan 2027" in UTC, so the server and the browser print the same text. */
function day(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
}

function size(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function YourDataView({ workspaceName, role, exports, deletionScheduledFor, deletionStarted }: YourDataViewProps) {
  const { notify } = useToast();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirmText, setConfirmText] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const canExport = role === "owner" || role === "admin";
  const isOwner = role === "owner";
  const nameMatches = confirmText.trim() === workspaceName.trim();
  const building = exports.some((e) => e.state === "preparing");

  // While an export is being built, look again every few seconds. Stops by itself once none is.
  useEffect(() => {
    if (!building) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [building, router]);

  function handleExport() {
    startTransition(async () => {
      const res = await requestExportAction();
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Preparing your export. This page updates when it is ready.", "success");
        router.refresh();
      }
    });
  }

  function handleConfirmDelete() {
    startTransition(async () => {
      const res = await requestDeletionAction({ confirmName: confirmText.trim() });
      setDeleteDialogOpen(false);
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify(`Deletion scheduled for ${day(res.data.scheduledFor)}`, "success");
        setConfirmText("");
        router.refresh();
      }
    });
  }

  function handleCancelDeletion() {
    startTransition(async () => {
      const res = await cancelDeletionAction();
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Deletion canceled. Your workspace is back to normal.", "success");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-foreground">Export all data</h2>
            <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
              Get a <strong className="text-foreground">.zip</strong> with your brands, content, posts, channels, leads, analytics, strategy, usage and audit log as
              readable files, plus a download link for every file you uploaded or created. It stays available for {EXPORT_RETENTION_DAYS} days, up to 3 exports a day.
              {!canExport && " Only an owner or admin can export."}
            </p>
          </div>
          {canExport && !deletionStarted && (
            <Button type="button" variant="ghost" loading={isPending} disabled={building} onClick={handleExport} className="min-h-[40px] flex-shrink-0">
              <Download className="mr-1.5 h-4 w-4" />
              {building ? "Preparing…" : "Prepare export"}
            </Button>
          )}
        </div>

        {canExport && exports.length > 0 && (
          <ul className="space-y-2" aria-label="Recent exports">
            {exports.map((e) => (
              <li key={e.id} className="panel flex flex-col gap-2 !p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5 text-sm">
                  {e.state === "preparing" && <Spinner className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />}
                  {e.state === "ready" && <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />}
                  {e.state === "failed" && <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-destructive" />}
                  {e.state === "expired" && <Clock className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />}
                  <div>
                    <div className="font-medium text-foreground">
                      {e.state === "preparing" && (e.label ? `${e.label}…` : "Waiting to start…")}
                      {e.state === "ready" && "Ready to download"}
                      {e.state === "failed" && "This export did not finish"}
                      {e.state === "expired" && "Expired"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Asked for {day(e.createdAt)}
                      {e.state === "ready" && e.expiresAt && ` · ${size(e.sizeBytes)} · available until ${day(e.expiresAt)}`}
                      {e.state === "failed" && e.error && ` · ${e.error}`}
                      {e.state === "expired" && ` · the file was removed after ${EXPORT_RETENTION_DAYS} days`}
                    </div>
                  </div>
                </div>
                {e.state === "ready" && (
                  <a href={`/api/exports/download?id=${e.id}`} className="btn-primary min-h-[36px] flex-shrink-0 px-4 py-2 text-xs">
                    <Download className="mr-1.5 inline h-3.5 w-3.5" />
                    Download
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {deletionScheduledFor ? (
        <Card className="space-y-4 border-destructive/40 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">This workspace will be deleted on {day(deletionScheduledFor)}</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {deletionStarted
                  ? "The 30 days are over and the files are being deleted now. It can no longer be cancelled."
                  : "Until then it is locked: nothing is published, no AI runs, and your team cannot open it. On that day every brand, post, file and member record is permanently removed. Export what you need above, or change your mind."}
              </p>
            </div>
          </div>
          {deletionStarted ? null : isOwner ? (
            <Button type="button" variant="ghost" loading={isPending} onClick={handleCancelDeletion} className="min-h-[40px]">
              <RotateCcw className="mr-1.5 h-4 w-4" />
              Cancel deletion
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">Only the owner can cancel the deletion.</p>
          )}
        </Card>
      ) : (
        <Card className="space-y-4 border-destructive/40 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">Delete this workspace</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Deleting <strong className="text-foreground">{workspaceName}</strong> locks it now and removes it for good after{" "}
                <strong className="text-foreground">{DELETION_GRACE_DAYS} days</strong>. In those days the owner can cancel. After that every brand, post, file and
                member record is permanently deleted. If you pay for a plan, cancel it first. Export your data above before you start.
              </p>
              <ul className="list-disc space-y-0.5 pl-4 pt-1 text-xs leading-relaxed text-muted-foreground">
                <li>Posts that fall due during those days are not sent.</li>
                <li>Posts already on your social accounts and website stay there.</li>
                <li>Blog posts your website reads live from Growth OS stop appearing once the workspace is deleted.</li>
                <li>Invoice records are kept, as tax law requires. Sign-in accounts are not deleted.</li>
              </ul>
            </div>
          </div>

          {isOwner ? (
            <>
              <div className="space-y-2 sm:max-w-md">
                <label htmlFor="delete-workspace-confirm" className="text-xs font-semibold text-foreground">
                  Type <strong>{workspaceName}</strong> to confirm
                </label>
                <input
                  id="delete-workspace-confirm"
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={workspaceName}
                  autoComplete="off"
                  className="input w-full"
                />
              </div>
              <div>
                <Button
                  type="button"
                  disabled={!nameMatches || isPending}
                  onClick={() => setDeleteDialogOpen(true)}
                  className="min-h-[40px] bg-destructive text-white hover:opacity-90"
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  Delete this workspace
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Only the owner can delete the workspace.</p>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={deleteDialogOpen}
        title="Schedule workspace deletion"
        message={`"${workspaceName}" will be locked now and permanently deleted after ${DELETION_GRACE_DAYS} days. You can cancel until then.`}
        confirmLabel="Delete workspace"
        destructive
        busy={isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </div>
  );
}
