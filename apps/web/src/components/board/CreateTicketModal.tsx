"use client";

import { useState, useTransition } from "react";
import { TICKET_FORMATS, TICKET_PRIORITIES, TICKET_SIZES, TICKET_SOURCES, TICKET_STATUSES, TICKET_TYPES, parseDuration, type TicketPriority, type TicketSource, type TicketStatus, type TicketType } from "@growth-os/shared";
import { createTicketAction } from "@/app/(app)/board/actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import type { BoardProject, Person } from "./types";

interface CreateProps {
  /** People who may work on the board. */
  people: Person[];
  brands: { id: string; name: string }[];
  projects: BoardProject[];
  /** The project page's own project, chosen already. */
  projectId?: string;
  /** The day chosen on the calendar. */
  due?: string;
  activeBrandId: string | null;
  meId: string;
  canAssignOthers: boolean;
  onClose: () => void;
  onCreated: (number: number | null) => void;
}

export function CreateTicketModal({ people, brands, projects, projectId: fromPage, due: fromDay, activeBrandId, meId, canAssignOthers, onClose, onCreated }: CreateProps) {
  const [isPending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<TicketType>("task");
  const [priority, setPriority] = useState<TicketPriority>("medium");
  const [status, setStatus] = useState<Exclude<TicketStatus, "done">>("backlog");
  const [assigneeId, setAssigneeId] = useState(canAssignOthers ? "" : meId);
  // Someone who cannot accept their own work is offered a person with full access.
  const [reviewerId, setReviewerId] = useState(canAssignOthers ? meId : (people.find((p) => p.level === 3 && p.userId !== meId)?.userId ?? meId));
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState(fromDay ?? "");
  const [brandId, setBrandId] = useState(activeBrandId ?? "");
  const [projectId, setProjectId] = useState(fromPage ?? "");
  const [format, setFormat] = useState("");
  const [size, setSize] = useState("");
  const [source, setSource] = useState<TicketSource | "">("");
  const [links, setLinks] = useState("");
  const [estimate, setEstimate] = useState("");
  const { notify } = useToast();
  // Brand and project are asked separately; a project is always for one brand.
  const forBrand = projects.filter((p) => (p.status === "active" || p.status === "on_hold" || p.id === fromPage) && (!brandId || p.brandId === brandId || p.brandId === null));
  const chooseBrand = (next: string) => {
    setBrandId(next);
    if (next && projects.find((p) => p.id === projectId)?.brandId !== next) setProjectId("");
  };
  const [error, setError] = useState<string | null>(null);

  const create = () =>
    startTransition(async () => {
      setError(null);
      const refs = links.split(/\s+/).filter(Boolean);
      // Said here in plain words; the server checks the same rule again.
      if (refs.some((l) => !l.startsWith("https://"))) return setError("A link has to start with https://.");
      const minutes = estimate.trim() ? parseDuration(estimate) : null;
      if (estimate.trim() && !minutes) return setError("Write the estimate like 2h, 45m or 1h 30m.");
      if (startDate && dueDate && startDate > dueDate) return setError("The start date has to be on or before the due date.");
      const res = await createTicketAction({
        title, description, type, priority, status, brandId: brandId || null, assigneeId: assigneeId || null, reviewerId: reviewerId || null, dueDate: dueDate || null,
        projectId: projectId || null, format: format.trim() || null, size: size.trim() || null, source: source || null,
        links: refs, estimateMinutes: minutes, startDate: startDate || null,
      });
      if (res.ok) {
        if (res.data.problem) notify(`Task created, but a link was not added: ${res.data.problem}`, "error");
        onCreated(res.data.number);
      }
      else setError(res.error.message);
    });

  const field = "block space-y-1.5";
  const input = "input !text-sm";
  const assignable = canAssignOthers ? people : people.filter((p) => p.userId === meId);
  return (
    <Modal open onClose={() => !isPending && onClose()} title="New task" size="lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <label className={field}>
          <span className="label">What needs doing?</span>
          <input className={input} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={field}>
          <span className="label">Details (optional)</span>
          <textarea className={input} rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={field}>
            <span className="label">Who does it</span>
            <select className={input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">Nobody yet</option>
              {assignable.map((p) => <option key={p.userId} value={p.userId}>{p.name}{p.userId === meId ? " (you)" : ""}</option>)}
            </select>
          </label>
          <label className={field}>
            <span className="label">Who checks it</span>
            <select className={input} value={reviewerId} onChange={(e) => setReviewerId(e.target.value)}>
              <option value="">Nobody</option>
              {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}{p.userId === meId ? " (you)" : ""}</option>)}
            </select>
          </label>
          <label className={field}>
            <span className="label">Type</span>
            <select className={input} value={type} onChange={(e) => setType(e.target.value as TicketType)}>
              {Object.entries(TICKET_TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className={field}>
            <span className="label">Priority</span>
            <select className={input} value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)}>
              {Object.entries(TICKET_PRIORITIES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className={field}>
            <span className="label">Column</span>
            <select className={input} value={status} onChange={(e) => setStatus(e.target.value as Exclude<TicketStatus, "done">)}>
              {TICKET_STATUSES.filter((s) => s.id !== "done").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className={field}>
            <span className="label">Start date (optional)</span>
            <input type="date" className={input} max={dueDate || undefined} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label className={field}>
            <span className="label">Due date (optional)</span>
            <input type="date" className={input} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          {brands.length > 1 && (
            <label className={field}>
              <span className="label">Brand (client)</span>
              <select className={input} value={brandId} onChange={(e) => chooseBrand(e.target.value)}>
                <option value="">No particular brand</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          )}
          {forBrand.length > 0 && (
            <label className={field}>
              <span className="label">Project</span>
              <select className={input} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">No project</option>
                {forBrand.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-xs font-semibold text-foreground">The brief (optional)</legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={field}>
              <span className="label">Estimate</span>
              <input className={input} maxLength={20} value={estimate} onChange={(e) => setEstimate(e.target.value)} placeholder="e.g. 4h" />
            </label>
            <label className={field}>
              <span className="label">Format</span>
              <input className={input} list="task-formats" maxLength={40} value={format} onChange={(e) => setFormat(e.target.value)} placeholder="e.g. Carousel" />
            </label>
            <label className={field}>
              <span className="label">Size</span>
              <input className={input} list="task-sizes" maxLength={40} value={size} onChange={(e) => setSize(e.target.value)} placeholder="e.g. 1080x1350" />
            </label>
            <label className={field}>
              <span className="label">Came from</span>
              <select className={input} value={source} onChange={(e) => setSource(e.target.value as TicketSource | "")}>
                <option value="">Not said</option>
                {Object.entries(TICKET_SOURCES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          <datalist id="task-formats">{TICKET_FORMATS.map((f) => <option key={f} value={f} />)}</datalist>
          <datalist id="task-sizes">{TICKET_SIZES.map((s) => <option key={s} value={s} />)}</datalist>
          <label className={field}>
            <span className="label">Reference links</span>
            <textarea className={input} rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://… one per line, up to 5. Files can be added once the task is created." />
          </label>
        </fieldset>
        <p className="text-xs text-muted-foreground">The person who checks it accepts the finished work. Only they, or someone with full board access, can move it to Done.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={isPending} onClick={onClose} className="min-h-[40px] text-xs">Cancel</Button>
          <Button type="submit" loading={isPending} disabled={!title.trim()} className="min-h-[40px] text-xs">Create task</Button>
        </div>
      </form>
    </Modal>
  );
}
