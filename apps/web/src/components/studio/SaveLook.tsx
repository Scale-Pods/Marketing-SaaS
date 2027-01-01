"use client";

import { useState, useTransition } from "react";
import { Bookmark, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { saveLookAction } from "@/app/(app)/studio/actions";

/** Keep the look of this post for next time, under a name. */
export function SaveLook({ studioJobId, variant, suggested, onSaved }: { studioJobId: string; variant: number; suggested: string; onSaved: () => void }) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [label, setLabel] = useState(suggested);

  if (saved)
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Check className="h-3.5 w-3.5 text-primary" /> Look saved
      </span>
    );
  if (!open)
    return (
      <Button variant="ghost" onClick={() => setOpen(true)} className="min-h-[36px]">
        <Bookmark className="mr-1.5 h-3.5 w-3.5" /> Save this look
      </Button>
    );

  function save(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await saveLookAction({ studioJobId, label: label.trim(), variant });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setSaved(true);
      notify("Look saved. Find it under Look, in Saved.", "success");
      onSaved();
    });
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-2">
      <input autoFocus aria-label="Name of the look" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name this look" className="input !min-h-[36px] !w-48 !py-1 text-xs" />
      <Button type="submit" loading={isPending} disabled={!label.trim()} className="min-h-[36px]">
        Save
      </Button>
    </form>
  );
}
