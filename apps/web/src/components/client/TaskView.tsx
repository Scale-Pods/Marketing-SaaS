"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText } from "lucide-react";
import type { ClientTask, FileType } from "@growth-os/shared";
import { clientCommentAction, clientDecideAction } from "@/app/client/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { StageBadge } from "./StageBadge";

interface ViewFile {
  id: string;
  name: string;
  type: FileType;
  view: string | null;
  download: string;
}
type View = Omit<ClientTask, "versions"> & { versions: (Omit<ClientTask["versions"][number], "files"> & { files: ViewFile[] })[] };

/** In the reader's own time, so it is written in the browser. */
function When({ at }: { at: string }) {
  const [text, setText] = useState("");
  useEffect(() => setText(new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })), [at]);
  return <time dateTime={at}>{text}</time>;
}

function Files({ files }: { files: ViewFile[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {files.map((f) => (
        <li key={f.id} className="panel space-y-2 !p-2">
          {f.view && f.type === "image" ? (
            <img src={f.view} alt={f.name} className="max-h-80 w-full rounded-lg object-contain" />
          ) : f.view && f.type === "video" ? (
            <video src={f.view} controls preload="metadata" className="max-h-80 w-full rounded-lg" />
          ) : (
            <a href={f.view ?? f.download} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg p-3 text-sm text-foreground underline-offset-2 hover:underline">
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              Open
            </a>
          )}
          <div className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{f.name}</span>
            <a href={f.download} className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary underline underline-offset-2">
              <Download className="h-3.5 w-3.5" aria-hidden />
              Download
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function TaskView({ task }: { task: View }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [comment, setComment] = useState("");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, then?: () => void) =>
    startTransition(async () => {
      const res = await action();
      if (!res.ok) {
        notify(res.error.message, "error");
        // what is on screen may be out of date
        return router.refresh();
      }
      then?.();
      router.refresh();
    });

  const waiting = task.versions.find((v) => v.id === task.awaitingVersionId) ?? null;
  const latest = waiting ?? task.versions[0] ?? null;
  const older = task.versions.filter((v) => v.id !== latest?.id);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <StageBadge stage={task.stage} />
          <span className="text-xs text-muted-foreground">
            {task.orgName} · {task.projectName}
          </span>
        </div>
        <h1 className="break-words text-2xl font-bold tracking-tighter text-foreground">{task.title}</h1>
        <p className="text-xs text-muted-foreground">
          {[task.dueDate && `Due ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${task.dueDate}T00:00:00Z`))}`, task.format, task.size].filter(Boolean).join(" · ")}
        </p>
      </div>

      {task.brief && (
        <Card className="space-y-1 p-5">
          <h2 className="text-xs font-semibold text-foreground">Your request</h2>
          <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{task.brief}</p>
        </Card>
      )}

      {latest ? (
        <Card className="space-y-3 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            {task.stage === "delivered" ? "Final files" : `Version ${latest.number}`}
          </h2>
          <Files files={latest.files} />
          {waiting ? (
            <div className="space-y-2 border-t border-border/60 pt-3">
              {asking ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(() => clientDecideAction({ ticketId: task.id, versionId: waiting.id, approve: false, note: note.trim() }), () => { setAsking(false); setNote(""); notify("Sent to the team.", "success"); });
                  }}
                >
                  <textarea autoFocus aria-label="What should change" className="input w-full !text-sm" rows={3} maxLength={1000} placeholder="What should change?" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" loading={isPending} disabled={!note.trim()} className="min-h-[36px] text-xs">Send changes</Button>
                    <Button type="button" variant="ghost" onClick={() => setAsking(false)} className="min-h-[36px] text-xs">Cancel</Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" loading={isPending} onClick={() => run(() => clientDecideAction({ ticketId: task.id, versionId: waiting.id, approve: true, note: "" }), () => notify("Approved. Thank you.", "success"))} className="min-h-[36px] text-xs">
                    Approve
                  </Button>
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setAsking(true)} className="min-h-[36px] text-xs">Ask for changes</Button>
                </div>
              )}
            </div>
          ) : (
            latest.decision && <p className="border-t border-border/60 pt-3 text-xs text-muted-foreground">{latest.decision === "approved" ? "You approved this." : `You asked for changes: “${latest.note ?? ""}”`}</p>
          )}
        </Card>
      ) : (
        <p className="panel !p-4 text-sm text-muted-foreground">Nothing has been sent to you to check yet.</p>
      )}

      {older.length > 0 && (
        <details className="panel !p-4">
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Earlier versions ({older.length})</summary>
          <div className="mt-3 space-y-4">
            {older.map((v) => (
              <div key={v.id} className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Version {v.number}
                  {v.decision === "changes" && ` · you asked for changes: “${v.note ?? ""}”`}
                  {v.decision === "approved" && " · you approved it"}
                </p>
                <Files files={v.files} />
              </div>
            ))}
          </div>
        </details>
      )}

      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold text-foreground">Comments</h2>
        {task.comments.length === 0 && <p className="text-sm text-muted-foreground">No comments yet.</p>}
        <ul className="space-y-3">
          {task.comments.map((c) => (
            <li key={c.id}>
              <p className="text-xs text-muted-foreground">
                <strong className="text-foreground">{c.mine ? "You" : c.name}</strong> · <When at={c.at} />
              </p>
              <p className="whitespace-pre-wrap break-words text-sm text-foreground">{c.body}</p>
            </li>
          ))}
        </ul>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => clientCommentAction({ ticketId: task.id, body: comment.trim() }), () => setComment(""));
          }}
        >
          <textarea aria-label="Add a comment" className="input w-full !text-sm" rows={2} maxLength={2000} placeholder="Write to the team" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="flex justify-end">
            <Button type="submit" loading={isPending} disabled={!comment.trim()} className="min-h-[36px] text-xs">Comment</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
