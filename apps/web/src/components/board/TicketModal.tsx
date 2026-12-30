"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Link2, Paperclip, Pencil, Send, Trash2, Undo2 } from "lucide-react";
import {
  TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES, extractMentions, formatDuration, parseDuration, resolutionOf, splitMentions, taskPercent, ticketActivityText, ticketKey,
  type BoardTicket, type TicketStatus, TICKET_FORMATS, TICKET_SIZES, TICKET_SOURCES } from "@growth-os/shared";
import { addTicketAttachmentAction, addTicketCommentAction, deleteTicketAction, linkCreativeAction, removeTicketAttachmentAction, updateTicketAction, shareCommentAction } from "@/app/(app)/board/actions";
import { uploadTicketFile } from "@/lib/client/upload";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { Avatar, Priority, TypeDot } from "./parts";
import { Subtasks, TimeLog } from "./TaskParts";
import { ClientPanel } from "./ClientPanel";
import { Versions } from "./Versions";
import type { BoardLevel, BoardProject, Person, TicketDetail } from "./types";

interface TicketModalProps {
  ticket: BoardTicket;
  /** Comments, files and history; null while they are on the way. */
  detail: TicketDetail | null;
  people: Person[];
  brands: { id: string; name: string }[];
  projects: BoardProject[];
  /** The tasks on screen: what a subtask can be made part of. */
  tickets: BoardTicket[];
  onOpen: (n: number) => void;
  meId: string;
  level: BoardLevel;
  onClose: () => void;
  onMove: (status: TicketStatus) => void;
}

/** When something happened, in the reader's own time. */
function When({ at }: { at: string }) {
  const [text, setText] = useState("");
  useEffect(() => setText(new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })), [at]);
  return <time dateTime={at}>{text}</time>;
}

export function TicketModal({ ticket, detail, people, brands, projects, tickets, onOpen, meId, level, onClose, onMove }: TicketModalProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [picked, setTab] = useState<"versions" | "comments" | "files" | "time" | "history" | null>(null);
  // A task with work to look at opens on it.
  const tab = picked ?? (detail?.versions.length ? "versions" : "comments");
  const [editing, setEditing] = useState<{ title: string; description: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [comment, setComment] = useState("");
  const [showClient, setShowClient] = useState(false);
  const [link, setLink] = useState("");
  const [uploading, setUploading] = useState(false);
  const [due, setDue] = useState(ticket.dueDate ?? "");
  useEffect(() => setDue(ticket.dueDate ?? ""), [ticket.dueDate]);
  const [start, setStart] = useState(ticket.startDate ?? "");
  useEffect(() => setStart(ticket.startDate ?? ""), [ticket.startDate]);
  const [format, setFormat] = useState(ticket.format ?? "");
  useEffect(() => setFormat(ticket.format ?? ""), [ticket.format]);
  const [size, setSize] = useState(ticket.size ?? "");
  useEffect(() => setSize(ticket.size ?? ""), [ticket.size]);
  const asEstimate = ticket.estimateMinutes ? formatDuration(ticket.estimateMinutes) : "";
  const [estimate, setEstimate] = useState(asEstimate);
  useEffect(() => setEstimate(asEstimate), [asEstimate]);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const person = (id: string | null) => people.find((p) => p.userId === id);
  const workers = people.filter((p) => p.level >= 2);
  const manage = level === "full";
  const canChange = manage || (level === "edit" && [ticket.reporterId, ticket.assigneeId, ticket.reviewerId].includes(meId));
  const canAdd = level !== "view";
  const decides = canChange && (manage || ticket.reviewerId === meId);
  const outcome = resolutionOf(ticket);
  // Until the details arrive, what the list already holds.
  const subtasks = detail?.subtasks ?? tickets.filter((t) => t.parentId === ticket.id);
  const parent = detail?.parent ?? tickets.find((t) => t.id === ticket.parentId) ?? null;
  const percent = taskPercent(ticket, subtasks);
  const parents = tickets.filter((t) => t.parentId === null && t.id !== ticket.id);
  const saveEstimate = () => {
    if (estimate.trim() === asEstimate) return;
    const minutes = estimate.trim() ? parseDuration(estimate) : null;
    if (estimate.trim() && !minutes) {
      setEstimate(asEstimate);
      return notify("Write the estimate like 2h, 45m or 1h 30m.", "error");
    }
    change({ estimateMinutes: minutes });
  };
  /** Saved when the field is left, not while the year is half typed. A start after the due date is put back. */
  const saveDates = () => {
    if ((start === (ticket.startDate ?? "") && due === (ticket.dueDate ?? "")) || (start && start < "2000-01-01") || (due && due < "2000-01-01")) return;
    if (start && due && start > due) {
      setStart(ticket.startDate ?? "");
      setDue(ticket.dueDate ?? "");
      return notify("The start date has to be on or before the due date.", "error");
    }
    change({ startDate: start || null, dueDate: due || null });
  };
  // "@" and what has been typed since, while it is still one word.
  const typing = /(?:^|\s)@([^\s@]*)$/.exec(comment)?.[1];
  const suggestions = typing === undefined ? [] : people.filter((p) => p.userId !== meId && p.name.toLowerCase().includes(typing.toLowerCase())).slice(0, 5);

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, then?: () => void) =>
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return notify(res.error.message, "error");
      then?.();
      router.refresh();
    });
  const change = (changes: Record<string, unknown>, then?: () => void) => run(() => updateTicketAction({ ticketId: ticket.id, changes }), then);

  async function upload(file: File) {
    setUploading(true);
    try {
      const brandId = ticket.brandId ?? brands[0]?.id;
      if (!brandId) throw new Error("Add a brand in Business before adding files.");
      const path = await uploadTicketFile(file, brandId);
      const res = await addTicketAttachmentAction({ ticketId: ticket.id, name: file.name.slice(0, 200), path });
      if (!res.ok) throw new Error(res.error.message);
      router.refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : "The file could not be added.", "error");
    } finally {
      setUploading(false);
    }
  }

  const button = "min-h-[36px] !px-3 text-xs";
  const small = "input !py-1.5 !text-xs";
  const personSelect = (label: string, key: "assigneeId" | "reviewerId" | "reporterId", options: Person[]) => (
    <Field label={label}>
      {manage ? (
        <select aria-label={label} className={small} value={ticket[key] ?? ""} disabled={isPending} onChange={(e) => change({ [key]: e.target.value || null })}>
          <option value="">Nobody</option>
          {/* someone who can no longer work on the board stays shown where they already are */}
          {ticket[key] && !options.some((p) => p.userId === ticket[key]) && <option value={ticket[key]!}>{person(ticket[key])?.name ?? "Someone who has left"}</option>}
          {options.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
      ) : (
        <span className="flex items-center gap-1.5"><Avatar person={person(ticket[key])} size={18} />{person(ticket[key])?.name ?? "Nobody"}</span>
      )}
    </Field>
  );

  return (
    <Modal open onClose={onClose} title={`${ticketKey(ticket.number)} · ${ticket.title}`} size="xl">
      <div className="grid gap-5 lg:grid-cols-[1fr_240px]">
        <div className="min-w-0 space-y-4">
          <p className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><TypeDot type={ticket.type} />{TICKET_TYPES[ticket.type]}</span>
            <Priority value={ticket.priority} label />
          </p>
          {ticket.parentId && parent && (
            <button type="button" onClick={() => onOpen(parent.number)} className="block text-left text-xs font-semibold text-primary underline">
              Part of {ticketKey(parent.number)} · {parent.title}
            </button>
          )}
          {ticket.rejectionNote && ticket.status !== "done" && (
            <p className="flex gap-2 rounded-xl border border-[var(--accent-orange)]/40 bg-[rgb(var(--accent-orange-rgb)/0.12)] px-3 py-2.5 text-sm text-[var(--accent-orange)]">
              <Undo2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
              <span><strong>Sent back:</strong> {ticket.rejectionNote}</span>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {canChange && ticket.assigneeId === meId && ticket.status !== "in_review" && ticket.status !== "done" && (
              <Button type="button" onClick={() => onMove("in_review")} className={button}><Send className="h-3.5 w-3.5" />Send to be checked</Button>
            )}
            {decides && ticket.status === "in_review" && (
              <>
                <Button type="button" onClick={() => onMove("done")} className={button}><CheckCircle2 className="h-3.5 w-3.5" />Accept</Button>
                <Button type="button" variant="ghost" onClick={() => onMove("in_progress")} className={button}><Undo2 className="h-3.5 w-3.5" />{ticket.assigneeId === meId ? "Take back" : "Send back"}</Button>
              </>
            )}
            {canChange && !editing && (
              <Button type="button" variant="ghost" onClick={() => setEditing({ title: ticket.title, description: ticket.description })} className={button}><Pencil className="h-3.5 w-3.5" />Edit</Button>
            )}
            {manage && (
              <Button type="button" variant="ghost" onClick={() => setDeleting(true)} className={`${button} text-destructive`}><Trash2 className="h-3.5 w-3.5" />Delete</Button>
            )}
          </div>

          {editing ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                change(editing, () => setEditing(null));
              }}
            >
              <input aria-label="Title" className="input !text-sm" maxLength={200} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
              <textarea aria-label="Details" className="input !text-sm" rows={5} maxLength={5000} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
              <div className="flex gap-2">
                <Button type="submit" loading={isPending} disabled={!editing.title.trim()} className={button}>Save</Button>
                <Button type="button" variant="ghost" onClick={() => setEditing(null)} className={button}>Cancel</Button>
              </div>
            </form>
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{ticket.description || "No details."}</p>
          )}

          {detail && <ClientPanel ticket={ticket} client={detail.client} hasVersion={detail.versions.length > 0} decides={decides} manage={manage} busy={isPending} run={run} />}

          {!ticket.parentId && <Subtasks ticket={ticket} subtasks={subtasks} people={people} canAdd={canAdd} onOpen={onOpen} />}

          <div className="flex flex-wrap gap-1 border-b border-border/60 pb-2" role="tablist">
            {([["versions", "Versions", detail?.versions.length], ["comments", "Comments", detail?.comments.length], ["files", "Files", detail?.attachments.length], ["time", "Time", ticket.loggedMinutes ? formatDuration(ticket.loggedMinutes) : 0], ["history", "History", 0]] as const).map(([id, name, count]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${tab === id ? "bg-[var(--fill-secondary)] text-foreground" : "text-muted-foreground"}`}>
                {name}{count ? ` (${count})` : ""}
              </button>
            ))}
          </div>

          {!detail ? (
            <p role="status" className="text-sm text-muted-foreground">Loading…</p>
          ) : tab === "versions" ? (
            <Versions ticket={ticket} detail={detail} people={people} brandId={ticket.brandId ?? brands[0]?.id} meId={meId} canChange={canChange} canComment={canAdd} decides={decides} manage={manage} />
          ) : tab === "comments" ? (
            <div className="space-y-3">
              {detail.comments.length === 0 && <p className="text-sm text-muted-foreground">No comments yet.</p>}
              <ul className="space-y-3">
                {detail.comments.map((c) => (
                  <li key={c.id} className="flex gap-2.5">
                    <Avatar person={person(c.authorId)} size={26} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-muted-foreground"><strong className="text-foreground">{c.clientName ? `${c.clientName} (client)` : (person(c.authorId)?.name ?? "Someone")}</strong> · <When at={c.at} />{c.versionId && ` · on V${detail.versions.find((v) => v.id === c.versionId)?.number ?? "?"}`}{!c.clientName && c.clientVisible && " · the client sees this"}
                        {!c.clientName && detail.client.shared && (manage || (canAdd && c.authorId === meId)) && (
                          <button type="button" disabled={isPending} onClick={() => run(() => shareCommentAction({ commentId: c.id, visible: !c.clientVisible }))} className="ml-2 font-semibold text-primary underline underline-offset-2">
                            {c.clientVisible ? "Hide from client" : "Show to client"}
                          </button>
                        )}
                      </p>
                      <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                        {splitMentions(c.body, people).map((part, i) => (part.mention ? <strong key={i} className="text-[var(--accent-green)]">{part.text}</strong> : <span key={i}>{part.text}</span>))}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              {canAdd && (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(() => addTicketCommentAction({ ticketId: ticket.id, body: comment, mentions: extractMentions(comment, people).slice(0, 10), ...(showClient ? { showClient: true } : {}) }), () => { setComment(""); setShowClient(false); });
                  }}
                >
                  {suggestions.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5" aria-label="People to mention">
                      {suggestions.map((p) => (
                        <li key={p.userId}>
                          <button
                            type="button"
                            onClick={() => {
                              setComment(comment.replace(/@[^\s@]*$/, `@${p.name} `));
                              box.current?.focus();
                            }}
                            className="flex items-center gap-1.5 rounded-full border border-border px-2 py-1 text-xs text-foreground"
                          >
                            <Avatar person={p} size={16} />{p.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <textarea ref={box} aria-label="Add a comment" className="input !text-sm" rows={2} maxLength={2000} placeholder="Add a comment. Type @ to mention someone, or paste a screenshot." value={comment} onChange={(e) => setComment(e.target.value)} onPaste={(e) => {
                    const image = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
                    if (!image) return;
                    e.preventDefault();
                    // Kept with the task's files, and named in what is being written.
                    const name = `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${image.type.split("/")[1]}`;
                    void upload(new File([image], name, { type: image.type }));
                    setComment((c) => `${c}${c && !c.endsWith(" ") ? " " : ""}(${name} in Files) `);
                  }} />
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    {detail.client.shared && !detail.client.hidden && (
                      <label className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
                        <input type="checkbox" checked={showClient} onChange={(e) => setShowClient(e.target.checked)} />
                        Show this to the client
                      </label>
                    )}
                    <Button type="submit" loading={isPending} disabled={!comment.trim()} className={button}>Comment</Button>
                  </div>
                </form>
              )}
            </div>
          ) : tab === "time" ? (
            <TimeLog ticketId={ticket.id} entries={detail.time} people={people} meId={meId} canAdd={canAdd} manage={manage} />
          ) : tab === "files" ? (
            <div className="space-y-3">
              {detail.attachments.length === 0 && <p className="text-sm text-muted-foreground">No files or links yet.</p>}
              <ul className="space-y-2">
                {detail.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-2.5 text-sm">
                    {a.isLink ? <Link2 aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" /> : <Paperclip aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    {a.href ? (
                      <a href={a.href} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-foreground underline-offset-2 hover:underline">{a.name}</a>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{a.name} (cannot be opened right now)</span>
                    )}
                    <span className="shrink-0 text-[11px] text-muted-foreground">{person(a.addedBy)?.name ?? "Someone"}</span>
                    {canAdd && (manage || a.addedBy === meId) && (
                      <button type="button" aria-label={`Remove ${a.name}`} disabled={isPending} onClick={() => run(() => removeTicketAttachmentAction({ attachmentId: a.id }))} className="rounded p-1 text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                    )}
                  </li>
                ))}
              </ul>
              {canAdd && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                  <input
                    ref={picker}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    className="hidden"
                    aria-label="Choose a file"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void upload(file);
                    }}
                  />
                  <Button type="button" variant="ghost" loading={uploading} onClick={() => picker.current?.click()} className={button}><Paperclip className="h-3.5 w-3.5" />Add a file</Button>
                  <form
                    className="flex min-w-[220px] flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => addTicketAttachmentAction({ ticketId: ticket.id, name: "", link: link.trim() }), () => setLink(""));
                    }}
                  >
                    <input aria-label="Link" className={`${small} flex-1`} placeholder="Or paste a link (https://…)" value={link} onChange={(e) => setLink(e.target.value)} />
                    <Button type="submit" variant="ghost" disabled={!link.trim()} className={button}>Add link</Button>
                  </form>
                </div>
              )}
            </div>
          ) : (
            <ul className="space-y-2.5">
              {detail.activity.map((a) => (
                <li key={a.id} className="flex gap-2.5 text-sm">
                  <Avatar person={person(a.actorId)} size={22} />
                  <p className="min-w-0 text-muted-foreground">
                    <strong className="text-foreground">{person(a.actorId)?.name ?? "Someone"}</strong> {ticketActivityText(a, (id) => person(id)?.name ?? "someone")}
                    <span className="block text-[11px]"><When at={a.at} />{a.action === "version" && <button type="button" onClick={() => setTab("versions")} className="ml-2 font-semibold text-primary underline">Show</button>}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside className="panel h-fit space-y-3 !p-3.5 text-sm text-foreground">
          <Field label="Column">
            {canChange ? (
              <select aria-label="Column" className={small} value={ticket.status} onChange={(e) => onMove(e.target.value as TicketStatus)}>
                {TICKET_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            ) : (
              TICKET_STATUSES.find((s) => s.id === ticket.status)?.name
            )}
          </Field>
          {personSelect("Who does it", "assigneeId", workers)}
          {personSelect("Who checks it", "reviewerId", workers)}
          {personSelect("Raised by", "reporterId", people)}
          <Field label="Priority">
            {canChange ? (
              <select aria-label="Priority" className={small} value={ticket.priority} disabled={isPending} onChange={(e) => change({ priority: e.target.value })}>
                {Object.entries(TICKET_PRIORITIES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            ) : TICKET_PRIORITIES[ticket.priority]}
          </Field>
          <Field label="Type">
            {canChange ? (
              <select aria-label="Type" className={small} value={ticket.type} disabled={isPending} onChange={(e) => change({ type: e.target.value })}>
                {Object.entries(TICKET_TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            ) : TICKET_TYPES[ticket.type]}
          </Field>
          <Field label="Start date">
            {canChange ? (
              <input type="date" aria-label="Start date" className={small} value={start} onChange={(e) => setStart(e.target.value)} onBlur={saveDates} />
            ) : ticket.startDate ?? "None"}
          </Field>
          <Field label="Due date">
            {canChange ? (
              <input
                type="date"
                aria-label="Due date"
                className={small}
                value={due}
                onChange={(e) => setDue(e.target.value)}
                onBlur={saveDates}
              />
            ) : ticket.dueDate ?? "None"}
          </Field>
          <Field label="Done">
            {ticket.status === "done" ? "100% (accepted)" : subtasks.length > 0 ? `${percent}% from its subtasks` : canChange ? (
              <select aria-label="Done" className={small} value={ticket.progress} disabled={isPending} onChange={(e) => change({ progress: Number(e.target.value) })}>
                {[...new Set([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, ticket.progress])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}%</option>)}
              </select>
            ) : `${ticket.progress}%`}
          </Field>
          <Field label="Estimate">
            {canChange ? (
              <input aria-label="Estimate" className={small} placeholder="e.g. 4h" value={estimate} onChange={(e) => setEstimate(e.target.value)} onBlur={saveEstimate} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
            ) : asEstimate || "Not said"}
          </Field>
          {canChange && subtasks.length === 0 && (parents.length > 0 || ticket.parentId) && (
            <Field label="Part of">
              <select aria-label="Part of" className={small} value={ticket.parentId ?? ""} disabled={isPending} onChange={(e) => change({ parentId: e.target.value || null })}>
                <option value="">Nothing, a task of its own</option>
                {ticket.parentId && !parents.some((t) => t.id === ticket.parentId) && <option value={ticket.parentId}>{parent ? `${ticketKey(parent.number)} · ${parent.title}` : "Another task"}</option>}
                {parents.map((t) => <option key={t.id} value={t.id}>{ticketKey(t.number)} · {t.title}</option>)}
              </select>
            </Field>
          )}
          {projects.length > 0 && (
            <Field label="Project">
              {canChange && !ticket.parentId ? (
                <select aria-label="Project" className={small} value={ticket.projectId ?? ""} disabled={isPending} onChange={(e) => change({ projectId: e.target.value || null })}>
                  <option value="">No project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              ) : projects.find((p) => p.id === ticket.projectId)?.name ?? "No project"}
            </Field>
          )}
          {(detail?.post || (canChange && (detail?.posts.length ?? 0) > 0)) && (
            <Field label="Post in Creative Review">
              {canChange && detail ? (
                <select aria-label="Post in Creative Review" className={small} value={detail.post?.id ?? ""} disabled={isPending} onChange={(e) => run(() => linkCreativeAction({ ticketId: ticket.id, itemId: e.target.value || null }))}>
                  <option value="">None</option>
                  {detail.post && !detail.posts.some((c) => c.id === detail.post!.id) && <option value={detail.post.id}>{detail.post.title}</option>}
                  {detail.posts.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              ) : detail?.post?.title}
              {detail?.post && <Link href={`/review?item=${detail.post.id}`} className="mt-1 block text-xs font-semibold text-primary underline">Open it ({detail.post.status.replace("_", " ")})</Link>}
            </Field>
          )}
          <Field label="Format">
            {canChange ? (
              <input aria-label="Format" className={small} list="edit-formats" maxLength={40} value={format} onChange={(e) => setFormat(e.target.value)} onBlur={() => format.trim() !== (ticket.format ?? "") && change({ format: format.trim() || null })} />
            ) : ticket.format ?? "Not said"}
            <datalist id="edit-formats">{TICKET_FORMATS.map((f) => <option key={f} value={f} />)}</datalist>
          </Field>
          <Field label="Size">
            {canChange ? (
              <input aria-label="Size" className={small} list="edit-sizes" maxLength={40} value={size} onChange={(e) => setSize(e.target.value)} onBlur={() => size.trim() !== (ticket.size ?? "") && change({ size: size.trim() || null })} />
            ) : ticket.size ?? "Not said"}
            <datalist id="edit-sizes">{TICKET_SIZES.map((s) => <option key={s} value={s} />)}</datalist>
          </Field>
          <Field label="Came from">
            {canChange ? (
              <select aria-label="Came from" className={small} value={ticket.source ?? ""} disabled={isPending} onChange={(e) => change({ source: e.target.value || null })}>
                <option value="">Not said</option>
                {Object.entries(TICKET_SOURCES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            ) : ticket.source ? TICKET_SOURCES[ticket.source as keyof typeof TICKET_SOURCES] : "Not said"}
          </Field>
          {brands.length > 1 && (
            <Field label="Brand">
              {canChange && !ticket.parentId ? (
                <select aria-label="Brand" className={small} value={ticket.brandId ?? ""} disabled={isPending} onChange={(e) => change({ brandId: e.target.value || null })}>
                  <option value="">No particular brand</option>
                  {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              ) : brands.find((b) => b.id === ticket.brandId)?.name ?? "No particular brand"}
            </Field>
          )}
          <Field label="Outcome"><Badge tone={outcome === "Done" ? "green" : outcome === "Sent back" ? "orange" : "grey"}>{outcome}</Badge></Field>
        </aside>
      </div>
      <ConfirmDialog
        open={deleting}
        title={`Delete ${ticketKey(ticket.number)}?`}
        message={`Its versions, comments, files, time and history go with it. This cannot be undone.${subtasks.length ? " Its subtasks stay on the Board as tasks of their own." : ""}`}
        confirmLabel="Delete for good"
        destructive
        busy={isPending}
        onConfirm={() => run(() => deleteTicketAction({ ticketId: ticket.id }), () => { setDeleting(false); notify("Deleted.", "success"); onClose(); })}
        onCancel={() => setDeleting(false)}
      />
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}
