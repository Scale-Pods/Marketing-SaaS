"use client";

import type { BoardTicket } from "@growth-os/shared";
import { hideFromClientAction, sendToClientAction } from "@/app/(app)/board/actions";
import { Button } from "@/components/ui/Button";
import type { TaskClient } from "./types";

interface Props {
  ticket: BoardTicket;
  client: TaskClient;
  hasVersion: boolean;
  /** May send finished work out: the checker, or full board access. */
  decides: boolean;
  manage: boolean;
  busy: boolean;
  run: (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>) => void;
}

/** Shown on a task whose project a client can see: where it stands with them, and sending it for their approval. */
export function ClientPanel({ ticket, client, hasVersion, decides, manage, busy, run }: Props) {
  if (!client.shared && !client.briefBy) return null;
  const sendable = client.shared && !client.hidden && ticket.status === "done" && !ticket.deliveredAt && hasVersion && !(client.latestSent && client.state !== null);
  const says = client.hidden
    ? "Hidden from the client."
    : client.state === "awaiting"
      ? `Waiting for the client to check V${client.sentNumber ?? "?"}.`
      : client.state === "changes"
        ? `The client asked for changes${client.sentNumber ? ` to V${client.sentNumber}` : ""}.`
        : client.state === "approved"
          ? `The client approved V${client.sentNumber ?? "?"}.`
          : ticket.status === "done" && !hasVersion
            ? "To send this to the client, reopen it, add the work as a version and accept it."
            : "The client sees its title, due date and stage. Accept the work, then send it for their approval.";

  return (
    <section aria-label="Client" className="panel space-y-2 !p-3 text-xs">
      <p className="font-semibold text-foreground">
        Client{client.names.length > 0 && `: ${client.names.join(", ")}`}
      </p>
      {client.briefBy && <p className="text-muted-foreground">Requested by {client.briefBy}.</p>}
      {client.shared && <p className="text-muted-foreground">{says}</p>}
      {client.state === "changes" && client.note && <p className="whitespace-pre-wrap break-words text-foreground">“{client.note}”</p>}
      {client.shared && (
        <div className="flex flex-wrap items-center gap-3">
          {sendable && decides && (
            <Button type="button" disabled={busy} onClick={() => run(() => sendToClientAction({ ticketId: ticket.id }))} className="min-h-[36px] !px-3.5 text-xs">
              Send to client
            </Button>
          )}
          {manage && (
            <label className="flex items-center gap-2 text-muted-foreground">
              <input type="checkbox" checked={client.hidden} disabled={busy} onChange={(e) => run(() => hideFromClientAction({ ticketId: ticket.id, hidden: e.target.checked }))} />
              Hide this task from the client
            </label>
          )}
        </div>
      )}
    </section>
  );
}
