import Link from "next/link";
import { AlertTriangle, Lock } from "lucide-react";
import type { Organization } from "@growth-os/db";

/** "10 Jan 2027" in UTC, so the server and the browser print the same text. */
function day(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
}

/**
 * A strip across the top of every page while the workspace is locked. Only owners can open a locked workspace,
 * so this is what an owner sees; it says why, what is paused, and what to do.
 */
export function WorkspaceStatusBanner({ org, role }: { org: Organization; role: string }) {
  if (org.status !== "suspended") return null;

  if (org.suspended_reason === "deletion" && org.deletion_scheduled_for) {
    return (
      <div role="status" className="panel !bg-destructive/10 flex flex-col gap-2 !p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-destructive" />
          <div>
            <div className="font-semibold text-foreground">This workspace will be permanently deleted on {day(org.deletion_scheduled_for)}</div>
            <div className="text-xs text-muted-foreground">Until then nothing is published and no AI runs. You can export your data or cancel the deletion.</div>
          </div>
        </div>
        {role === "owner" && (
          <Link href="/settings/data" className="btn-primary flex-shrink-0 px-4 py-2 text-xs">
            Export or cancel
          </Link>
        )}
      </div>
    );
  }

  return (
    <div role="status" className="panel !bg-destructive/10 flex items-start gap-3 !p-4 text-sm">
      <Lock className="mt-0.5 h-4 w-4 flex-shrink-0 text-destructive" />
      <div>
        <div className="font-semibold text-foreground">This workspace has been suspended</div>
        <div className="text-xs text-muted-foreground">
          Publishing and AI work are paused and nothing can be changed. Your data is safe.{" "}
          <Link href="/legal/contact" className="underline underline-offset-2">
            Contact us
          </Link>{" "}
          to find out why and get it restored.
        </div>
      </div>
    </div>
  );
}
