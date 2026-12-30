"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Columns2, Download, FileText, PackageCheck, Paperclip, Trash2, X } from "lucide-react";
import { VERSION_FILES_MAX, VERSION_STATES, finalVersion, versionState, type BoardTicket, type VersionState } from "@growth-os/shared";
import { addTicketCommentAction, addVersionAction, deleteVersionAction, deliverTicketAction } from "@/app/(app)/board/actions";
import { uploadTicketFile } from "@/lib/client/upload";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import type { Person, TaskFile, TicketDetail } from "./types";

const TONE: Record<VersionState, "green" | "orange" | "blue" | "grey"> = { accepted: "green", sent_back: "orange", waiting: "blue", working: "grey", replaced: "grey" };
const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** A file shown as it is: a picture, a video, or a card for a PDF. */
export function FilePreview({ file, tall }: { file: TaskFile; tall?: boolean }) {
  const height = tall ? "max-h-[420px]" : "h-36";
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-black/30">
      {!file.view ? (
        <p className={`flex items-center justify-center p-4 text-center text-xs text-muted-foreground ${height}`}>This file cannot be shown right now.</p>
      ) : file.type === "video" ? (
        <video src={file.view} controls preload="metadata" className={`w-full object-contain ${height}`} />
      ) : file.type === "pdf" ? (
        <a href={file.view} target="_blank" rel="noopener noreferrer" className={`flex w-full flex-col items-center justify-center gap-2 p-4 text-xs font-semibold text-foreground ${tall ? "h-48" : "h-36"}`}>
          <FileText aria-hidden className="h-7 w-7 text-muted-foreground" />Open the PDF
        </a>
      ) : (
        <a href={file.view} target="_blank" rel="noopener noreferrer" aria-label={`Open ${file.name}`} className="block">
          <img src={file.view} alt={file.name} loading="lazy" className={`w-full object-contain ${height}`} />
        </a>
      )}
      <figcaption className="flex items-center gap-2 px-2 py-1.5 text-[11px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
        <a href={file.download} aria-label={`Download ${file.name}`} className="shrink-0 rounded p-0.5 hover:text-foreground"><Download className="h-3.5 w-3.5" /></a>
      </figcaption>
    </figure>
  );
}

interface Props {
  ticket: BoardTicket;
  detail: TicketDetail;
  people: Person[];
  brandId: string | undefined;
  meId: string;
  /** May add to the task's work: on the task, or full access. */
  canChange: boolean;
  canComment: boolean;
  /** May mark as delivered: the checker, or full access. */
  decides: boolean;
  manage: boolean;
}

export function Versions({ ticket, detail, people, brandId, meId, canChange, canComment, decides, manage }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [send, setSend] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [compare, setCompare] = useState<[string, string] | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const versions = detail.versions;
  const newest = versions[0]?.number ?? 0;
  const final = finalVersion(versions, ticket.status);
  const name = (id: string | null) => people.find((p) => p.userId === id)?.name ?? "Someone";

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, then?: () => void) =>
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return notify(res.error.message, "error");
      then?.();
      router.refresh();
    });

  async function add() {
    setUploading(true);
    try {
      if (!brandId) throw new Error("Add a brand in Business before adding files.");
      const files: { path: string; name: string }[] = [];
      // One at a time, so that a refusal names the file it was about.
      for (const file of chosen) files.push({ path: await uploadTicketFile(file, brandId), name: file.name.slice(0, 200) });
      const res = await addVersionAction({ ticketId: ticket.id, note, files, send: send && ticket.status !== "in_review" });
      if (!res.ok) throw new Error(res.error.message);
      setChosen([]);
      setNote("");
      notify(`V${newest + 1} added.`, "success");
      router.refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : "The version could not be added.", "error");
    } finally {
      setUploading(false);
    }
  }

  const pick = (files: FileList | null) => {
    const next = [...(files ?? [])];
    if (next.length > VERSION_FILES_MAX) notify(`A version takes ${VERSION_FILES_MAX} files at most.`, "error");
    setChosen(next.slice(0, VERSION_FILES_MAX));
  };
  const button = "min-h-[36px] !px-3 text-xs";
  const side = (id: string) => versions.find((v) => v.id === id);

  // asked and not yet answered: delivery would be refused
  const waitingForClient = detail.client.state === "awaiting" || detail.client.state === "changes";

  return (
    <div className="space-y-4">
      {ticket.status === "done" && waitingForClient && !ticket.deliveredAt && (
        <p className="rounded-xl border border-border/60 p-3 text-sm text-muted-foreground">Accepted by your team. It can be delivered once the client approves it.</p>
      )}
      {ticket.status === "done" && !(waitingForClient && !ticket.deliveredAt) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 p-3 text-sm">
          <PackageCheck aria-hidden className={`h-4 w-4 ${ticket.deliveredAt ? "text-[var(--accent-green)]" : "text-muted-foreground"}`} />
          <span className="min-w-0 flex-1 text-foreground">
            {ticket.deliveredAt ? `Delivered on ${day(ticket.deliveredAt)}.` : "Accepted, not yet delivered."}
            {final ? ` V${final.number} is the final version.` : ""}
          </span>
          {decides && (ticket.deliveredAt ? (
            <Button type="button" variant="ghost" loading={isPending} onClick={() => run(() => deliverTicketAction({ ticketId: ticket.id, delivered: false }))} className={button}>Undo delivery</Button>
          ) : (
            <Button type="button" loading={isPending} onClick={() => run(() => deliverTicketAction({ ticketId: ticket.id, delivered: true }), () => notify("Marked as delivered.", "success"))} className={button}>Mark as delivered</Button>
          ))}
        </div>
      )}

      {versions.length > 1 && (
        <Button type="button" variant="ghost" onClick={() => setCompare(compare ? null : [versions[1]!.id, versions[0]!.id])} className={button}>
          {compare ? <X className="h-3.5 w-3.5" /> : <Columns2 className="h-3.5 w-3.5" />}{compare ? "Close compare" : "Compare"}
        </Button>
      )}

      {compare ? (
        <div className="grid grid-cols-2 gap-3">
          {compare.map((id, at) => (
            <div key={at} className="min-w-0 space-y-2">
              <select aria-label={at === 0 ? "Left version" : "Right version"} className="input !py-1.5 !text-xs" value={id} onChange={(e) => setCompare(at === 0 ? [e.target.value, compare[1]] : [compare[0], e.target.value])}>
                {versions.map((v) => <option key={v.id} value={v.id}>V{v.number} · {VERSION_STATES[versionState(v, newest, ticket.status)]}</option>)}
              </select>
              {side(id)?.files.map((f) => <FilePreview key={f.id} file={f} tall />)}
            </div>
          ))}
        </div>
      ) : (
        <>
          {versions.length === 0 && <p className="text-sm text-muted-foreground">No versions yet. Add the work here and every round is kept as V1, V2 and so on.</p>}
          <ul className="space-y-3">
            {versions.map((v) => {
              const state = versionState(v, newest, ticket.status);
              const said = detail.comments.filter((c) => c.versionId === v.id);
              const removable = v.number === newest && !v.decision && (manage || (canChange && v.createdBy === meId));
              return (
                <li key={v.id} aria-label={`Version ${v.number}`} className="space-y-2 rounded-xl border border-border/60 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <strong className="text-sm text-foreground">V{v.number}</strong>
                    <Badge tone={TONE[state]}>{VERSION_STATES[state]}</Badge>
                    <span>{name(v.createdBy)} · {day(v.createdAt)}</span>
                    {removable && (
                      <button type="button" aria-label={`Remove V${v.number}`} disabled={isPending} onClick={() => run(() => deleteVersionAction({ versionId: v.id }))} className="ml-auto rounded p-1 hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                    )}
                  </div>
                  {v.note && <p className="whitespace-pre-wrap break-words text-sm text-foreground">{v.note}</p>}
                  {v.decisionNote && <p className="text-sm text-[var(--accent-orange)]">{name(v.decidedBy)}: {v.decisionNote}</p>}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{v.files.map((f) => <FilePreview key={f.id} file={f} />)}</div>
                  {said.length > 0 && (
                    <ul className="space-y-1.5 border-t border-border/40 pt-2">
                      {said.map((c) => (
                        <li key={c.id} className="break-words text-sm text-foreground"><strong className="text-xs">{name(c.authorId)}:</strong> <span className="whitespace-pre-wrap">{c.body}</span></li>
                      ))}
                    </ul>
                  )}
                  {canComment && (
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(() => addTicketCommentAction({ ticketId: ticket.id, body: feedback[v.id] ?? "", mentions: [], versionId: v.id }), () => setFeedback((f) => ({ ...f, [v.id]: "" })));
                      }}
                    >
                      <input aria-label={`Feedback on V${v.number}`} className="input flex-1 !py-1.5 !text-xs" maxLength={2000} placeholder={`Feedback on V${v.number}`} value={feedback[v.id] ?? ""} onChange={(e) => setFeedback((f) => ({ ...f, [v.id]: e.target.value }))} />
                      <Button type="submit" variant="ghost" disabled={!(feedback[v.id] ?? "").trim() || isPending} className={button}>Send</Button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {canChange && !compare && ticket.status !== "done" && (
        <div className="space-y-2 border-t border-border/60 pt-3">
          <input
            ref={picker}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,application/pdf,video/mp4,video/quicktime"
            className="hidden"
            aria-label="Choose the version's files"
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
          <Button type="button" variant="ghost" onClick={() => picker.current?.click()} className={button}><Paperclip className="h-3.5 w-3.5" />Choose files for V{newest + 1}</Button>
          {chosen.length > 0 && (
            <>
              <p className="break-words text-xs text-muted-foreground">{chosen.map((f) => f.name).join(", ")}</p>
              <textarea aria-label="What changed" className="input !text-sm" rows={2} maxLength={1000} placeholder="What changed in this version? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" loading={uploading} onClick={() => void add()} className={button}>Add V{newest + 1}</Button>
                {ticket.status !== "in_review" && (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />Send it to be checked</label>
                )}
                <button type="button" onClick={() => setChosen([])} className="text-xs font-semibold text-muted-foreground hover:text-foreground">Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
