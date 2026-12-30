"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Users } from "lucide-react";
import { inviteClientAction, removeClientAction, setClientProjectsAction } from "@/app/(app)/projects/client-actions";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

export interface ProjectClient {
  id: string;
  name: string;
  email: string;
  joined: boolean;
  /** Every project this client is shown. */
  projectIds: string[];
}

/** Who outside the team can see this project. Owners and admins only. */
export function ClientAccess({ projectId, projectName, clients }: { projectId: string; projectName: string; clients: ProjectClient[] }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<{ url: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<ProjectClient | null>(null);

  const here = clients.filter((c) => c.projectIds.includes(projectId));
  const elsewhere = clients.filter((c) => !c.projectIds.includes(projectId));

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, then?: () => void) =>
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return notify(res.error.message, "error");
      then?.();
      router.refresh();
    });

  const invite = (who: { name: string; email: string }) =>
    startTransition(async () => {
      const res = await inviteClientAction({ name: who.name, email: who.email, projectIds: [projectId] });
      if (!res.ok) return notify(res.error.message, "error");
      if (res.data.link) setLink({ url: res.data.link, name: who.name });
      else notify(`${who.name} can now see this project.`, "success");
      setName("");
      setEmail("");
      router.refresh();
    });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      notify("Link copied.", "success");
    } catch {
      notify("Select the link and copy it yourself.", "error");
    }
  };

  return (
    <>
      <Button type="button" variant="ghost" onClick={() => setOpen(true)} className="min-h-[36px] text-xs">
        <Users className="h-4 w-4" />
        Client access{here.length > 0 && ` (${here.length})`}
      </Button>
      <Modal open={open} onClose={() => { setOpen(false); setLink(null); }} title={`Client access: ${projectName}`} size="md">
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            A client sees this project’s tasks (title, due date and stage), the versions you send them, and the comments you choose to show. Your team’s notes, time and other
            comments stay private. Clients who are shown the same project see each other’s comments.
          </p>

          {here.length === 0 ? (
            <p className="text-muted-foreground">No client can see this project yet.</p>
          ) : (
            <ul className="space-y-2">
              {here.map((c) => (
                <li key={c.id} className="panel flex flex-wrap items-center gap-2 !p-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-foreground">{c.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{c.email} · {c.joined ? "Joined" : "Not joined yet"}</span>
                  </span>
                  {!c.joined && (
                    <button type="button" disabled={isPending} onClick={() => invite(c)} className="text-xs font-semibold text-primary underline underline-offset-2">New link</button>
                  )}
                  <button type="button" disabled={isPending} onClick={() => run(() => setClientProjectsAction({ clientId: c.id, projectIds: c.projectIds.filter((p) => p !== projectId) }))} className="text-xs font-semibold text-muted-foreground underline underline-offset-2">
                    Stop showing this project
                  </button>
                  <button type="button" disabled={isPending} onClick={() => setRemoving(c)} className="text-xs font-semibold text-destructive underline underline-offset-2">Remove client</button>
                </li>
              ))}
            </ul>
          )}

          {link && (
            <div role="status" className="panel space-y-2 !bg-primary/10 !p-3">
              <p className="text-foreground">Send this link to {link.name}. It works once, for 7 days, and only for their email address. We do not email it for you.</p>
              <p className="break-all text-xs text-muted-foreground">{link.url}</p>
              <Button type="button" variant="ghost" onClick={copy} className="min-h-[36px] text-xs"><Copy className="h-3.5 w-3.5" />Copy link</Button>
            </div>
          )}

          <form
            className="space-y-2 border-t border-border/60 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              invite({ name: name.trim(), email: email.trim() });
            }}
          >
            <p className="font-semibold text-foreground">Invite a client</p>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Client's name" className="input !w-auto min-w-0 flex-1" placeholder="Name" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} />
              <input aria-label="Client's email" type="email" className="input !w-auto min-w-0 flex-1" placeholder="Email" maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <Button type="submit" loading={isPending} disabled={!name.trim() || !email.trim()} className="min-h-[36px] text-xs">Invite</Button>
          </form>

          {elsewhere.length > 0 && (
            <div className="space-y-2 border-t border-border/60 pt-3">
              <p className="font-semibold text-foreground">Your other clients</p>
              <div className="flex flex-wrap gap-2">
                {elsewhere.map((c) => (
                  <button key={c.id} type="button" disabled={isPending} onClick={() => run(() => setClientProjectsAction({ clientId: c.id, projectIds: [...c.projectIds, projectId] }))} className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground">
                    Show to {c.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        title="Remove this client?"
        message={`${removing?.name ?? ""} can no longer see any of your projects. Their comments and approvals stay on your tasks.`}
        confirmLabel="Remove client"
        destructive
        busy={isPending}
        onConfirm={() => removing && run(() => removeClientAction({ clientId: removing.id }), () => setRemoving(null))}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}
