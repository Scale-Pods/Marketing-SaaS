import { getActiveViewAs } from "@/lib/server-only/view-as";
import { ExitViewAsButton } from "@/components/team/ExitViewAsButton";

/**
 * Shown on every screen while an owner previews the app as a teammate. Rendered by the root layout, and it does
 * nothing (no queries) unless the preview cookie is set. It verifies the preview is still valid before showing.
 */
export async function ViewAsBanner() {
  const viewAs = await getActiveViewAs();
  if (!viewAs) return null;
  return (
    <div role="status" className="sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs text-foreground backdrop-blur">
      <span>
        <strong>Preview:</strong> you are seeing the app as <strong>{viewAs.name}</strong> ({viewAs.role}). This shows their menu and screens only. You still act with your own access.
      </span>
      <ExitViewAsButton />
    </div>
  );
}
