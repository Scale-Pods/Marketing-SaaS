"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

type Result = { ok: true; data: { filesKept: boolean; filesFailed: boolean } } | { ok: false; error: { message: string } };

/** A delete button that says what will happen before it does it. */
export function DeleteStudioItem({ what, saved, run, onDeleted }: { what: "video" | "carousel"; saved: boolean; run: () => Promise<Result>; onDeleted: () => void }) {
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function confirm() {
    startTransition(async () => {
      const res = await run();
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setOpen(false);
      notify(res.data.filesFailed ? `The ${what} was deleted, but some of its files could not be removed.` : `The ${what} was deleted`, res.data.filesFailed ? "error" : "success");
      onDeleted();
    });
  }

  return (
    <>
      <Button type="button" variant="ghost" onClick={() => setOpen(true)} className="min-h-[36px] hover:!text-destructive">
        <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Delete this ${what}?`} size="md">
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            {saved
              ? `It leaves this studio. The copy you saved to your content library stays, with its files.`
              : `The ${what} and its files are removed for good. This cannot be undone.`}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending} className="min-h-[40px]">
              Cancel
            </Button>
            <Button type="button" loading={pending} onClick={confirm} className="min-h-[40px]">
              Delete {what}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
