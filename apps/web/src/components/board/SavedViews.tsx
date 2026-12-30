"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bookmark, Trash2 } from "lucide-react";
import { BOARD_VIEW_NAME_MAX, sameBoardView, type BoardViewSettings, type SavedBoardView } from "@growth-os/shared";
import { deleteBoardViewAction, saveBoardViewAction } from "@/app/(app)/board/actions";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";

interface Props {
  views: SavedBoardView[];
  /** What the Board is showing now. */
  current: BoardViewSettings;
  onApply: (settings: BoardViewSettings) => void;
}

/** Pick a saved view, save what is on screen under a name, or delete one. They are private to the person. */
export function SavedViews({ views, current, onApply }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  // the name being typed, or null while the box is closed
  const [name, setName] = useState<string | null>(null);
  // the view last picked or saved: its name is offered when saving again, so changing a view is one press
  const [last, setLast] = useState("");
  const [removing, setRemoving] = useState<SavedBoardView | null>(null);
  // named only while the screen really is that view
  const shown = views.find((v) => sameBoardView(v.settings, current));
  const replaces = name !== null && views.some((v) => v.name.toLowerCase() === name.trim().toLowerCase());

  const save = () =>
    startTransition(async () => {
      const res = await saveBoardViewAction({ name: (name ?? "").trim(), settings: { ...current } });
      if (!res.ok) return notify(res.error.message, "error");
      notify(replaces ? "View updated." : "View saved.", "success");
      setLast((name ?? "").trim());
      setName(null);
      router.refresh();
    });

  const remove = (view: SavedBoardView) =>
    startTransition(async () => {
      const res = await deleteBoardViewAction({ viewId: view.id });
      setRemoving(null);
      if (!res.ok) return notify(res.error.message, "error");
      setLast("");
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {views.length > 0 && (
        <select
          aria-label="Saved views"
          className="input !w-auto max-w-[14rem] !py-1.5 !text-xs font-semibold"
          value={shown?.id ?? ""}
          onChange={(e) => {
            const picked = views.find((v) => v.id === e.target.value);
            if (!picked) return;
            setLast(picked.name);
            onApply(picked.settings);
          }}
        >
          <option value="">Saved views</option>
          {views.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
      )}
      {name === null ? (
        !shown && (
          <button type="button" onClick={() => setName(last)} className="inline-flex items-center gap-1 font-semibold text-muted-foreground hover:text-foreground">
            <Bookmark className="h-3.5 w-3.5" aria-hidden />Save view
          </button>
        )
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input autoFocus aria-label="View name" className="input !w-44 !py-1.5 !text-xs" placeholder="Name this view" maxLength={BOARD_VIEW_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={isPending || !name.trim()} className="min-h-[32px] !px-3 text-xs">{replaces ? "Update view" : "Save"}</Button>
          <button type="button" onClick={() => setName(null)} className="font-semibold text-muted-foreground hover:text-foreground">Cancel</button>
        </form>
      )}
      {shown && name === null && (
        <button type="button" aria-label={`Delete the view ${shown.name}`} onClick={() => setRemoving(shown)} className="inline-flex items-center gap-1 font-semibold text-muted-foreground hover:text-destructive">
          <Trash2 className="h-3.5 w-3.5" aria-hidden />Delete view
        </button>
      )}
      <ConfirmDialog
        open={removing !== null}
        title="Delete this view?"
        message={`“${removing?.name ?? ""}” is removed from your list. No task is changed.`}
        confirmLabel="Delete view"
        destructive
        busy={isPending}
        onConfirm={() => removing && remove(removing)}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
