"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { clientBriefAction } from "@/app/client/actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

/** A new request from the client. It lands in the team's backlog. */
export function BriefButton({ projectId, projectName }: { projectId: string; projectName: string }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [dueDate, setDueDate] = useState("");

  const send = () =>
    startTransition(async () => {
      const res = await clientBriefAction({ projectId, title: title.trim(), details: details.trim(), dueDate });
      if (!res.ok) return notify(res.error.message, "error");
      notify("Sent. The team has your request.", "success");
      setTitle("");
      setDetails("");
      setDueDate("");
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <Button type="button" variant="ghost" onClick={() => setOpen(true)} className="min-h-[36px] text-xs">
        <Plus className="h-4 w-4" />
        Send a request
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`New request: ${projectName}`} size="md">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <label className="block space-y-1">
            <span className="label">What do you need?</span>
            <input aria-label="What do you need" className="input w-full" maxLength={200} required value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="label">Details</span>
            <textarea aria-label="Details" className="input w-full" rows={5} maxLength={5000} value={details} onChange={(e) => setDetails(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="label">Needed by (optional)</span>
            <input aria-label="Needed by" type="date" className="input !w-auto" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <Button type="submit" loading={isPending} disabled={!title.trim()} className="min-h-[36px] text-xs">Send request</Button>
        </form>
      </Modal>
    </>
  );
}
