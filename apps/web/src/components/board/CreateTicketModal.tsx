"use client";

import { useState, useTransition } from "react";
import { TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES, type TicketPriority, type TicketStatus, type TicketType } from "@growth-os/shared";
import { createTicketAction } from "@/app/(app)/board/actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { Person } from "./types";

interface CreateProps {
  /** People who may work on the board. */
  people: Person[];
  brands: { id: string; name: string }[];
  activeBrandId: string | null;
  meId: string;
  canAssignOthers: boolean;
  onClose: () => void;
  onCreated: (number: number | null) => void;
}

export function CreateTicketModal({ people, brands, activeBrandId, meId, canAssignOthers, onClose, onCreated }: CreateProps) {
  const [isPending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<TicketType>("task");
  const [priority, setPriority] = useState<TicketPriority>("medium");
  const [status, setStatus] = useState<Exclude<TicketStatus, "done">>("backlog");
  const [assigneeId, setAssigneeId] = useState(canAssignOthers ? "" : meId);
  // Someone who cannot accept their own work is offered a person with full access.
  const [reviewerId, setReviewerId] = useState(canAssignOthers ? meId : (people.find((p) => p.level === 3 && p.userId !== meId)?.userId ?? meId));
  const [dueDate, setDueDate] = useState("");
  const [brandId, setBrandId] = useState(activeBrandId ?? "");
  const [error, setError] = useState<string | null>(null);

  const create = () =>
    startTransition(async () => {
      setError(null);
      const res = await createTicketAction({ title, description, type, priority, status, brandId: brandId || null, assigneeId: assigneeId || null, reviewerId: reviewerId || null, dueDate: dueDate || null });
      if (res.ok) onCreated(res.data.number);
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
            <span className="label">Due date (optional)</span>
            <input type="date" className={input} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          {brands.length > 1 && (
            <label className={field}>
              <span className="label">Brand</span>
              <select className={input} value={brandId} onChange={(e) => setBrandId(e.target.value)}>
                <option value="">No particular brand</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          )}
        </div>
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
