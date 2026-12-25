"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

/** Work is never sent back without saying what should change. */
export function SendBackModal({ who, to, onClose, onSend }: { who: string | null; to: string; onClose: () => void; onSend: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <Modal open onClose={onClose} title={`Send back${who ? ` to ${who}` : ""}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (note.trim()) onSend(note.trim());
        }}
      >
        <label className="block space-y-1.5">
          <span className="label">What needs to change?</span>
          <textarea className="input !text-sm" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <p className="text-xs text-muted-foreground">The task moves to {to}.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} className="min-h-[40px] text-xs">Cancel</Button>
          <Button type="submit" disabled={!note.trim()} className="min-h-[40px] text-xs">Send back</Button>
        </div>
      </form>
    </Modal>
  );
}
