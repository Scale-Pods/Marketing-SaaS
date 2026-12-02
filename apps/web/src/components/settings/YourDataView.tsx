"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, Download, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { requestDeletion, requestExport } from "./pending-actions";

interface YourDataViewProps {
  workspaceName: string;
  userEmail?: string;
}

export function YourDataView({ workspaceName, userEmail }: YourDataViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [confirmText, setConfirmText] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const nameMatches = confirmText.trim() === workspaceName.trim();

  function handleExport() {
    startTransition(async () => {
      const res = await requestExport();
      if (!res.ok) notify(res.error.message, "error");
      else notify("Export requested", "success");
    });
  }

  function handleConfirmDelete() {
    startTransition(async () => {
      const res = await requestDeletion(confirmText.trim());
      setDeleteDialogOpen(false);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Workspace scheduled for deletion", "success");
    });
  }

  return (
    <div className="space-y-6">
      <Card className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-foreground">Export all data</h2>
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
            Download a complete archive of your brands, content items, scheduled posts, trend watches, and audit logs. It arrives as a{" "}
            <strong className="text-foreground">.zip</strong> link sent to{" "}
            <strong className="text-foreground">{userEmail ?? "your email"}</strong>.
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          loading={isPending}
          onClick={handleExport}
          className="min-h-[40px] flex-shrink-0"
        >
          <Download className="mr-1.5 h-4 w-4" />
          Export all data
        </Button>
      </Card>

      <Card className="space-y-4 border-destructive/40 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">
              Delete this workspace
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Deleting <strong className="text-foreground">{workspaceName}</strong> starts a{" "}
              <strong className="text-foreground">30-day grace period</strong>. During those 30 days, an owner can cancel deletion; after 30 days, all brands, media, posts, and team data are permanently removed.
            </p>
          </div>
        </div>

        <div className="space-y-2 sm:max-w-md">
          <label
            htmlFor="delete-workspace-confirm"
            className="text-xs font-semibold text-foreground"
          >
            Type <strong>{workspaceName}</strong> to confirm
          </label>
          <input
            id="delete-workspace-confirm"
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={workspaceName}
            className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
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
      </Card>

      <ConfirmDialog
        open={deleteDialogOpen}
        title="Schedule workspace deletion"
        message={`"${workspaceName}" will be queued for permanent deletion after the 30-day grace period.`}
        confirmLabel="Delete workspace"
        destructive
        busy={isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </div>
  );
}
