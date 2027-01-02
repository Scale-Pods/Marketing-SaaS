"use client";

import { aboutTime, creditsText, totalSecondsOf, type MakingStep } from "@growth-os/shared";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

interface ConfirmMakeProps {
  open: boolean;
  /** What is about to be made, such as "Moving slides video". */
  what: string;
  steps: MakingStep[];
  /** About what this press spends. */
  credits: number;
  balance: number;
  /** Something to know before saying yes, such as that filming is asked later. */
  note?: string;
  /** What can still be chosen before saying yes, such as the design of a picture. */
  children?: React.ReactNode;
  yes: string;
  busy?: boolean;
  onYes: () => void;
  onClose: () => void;
}

/** Asked before anything is made: the steps, what they cost, how long they take, and a yes. */
export function ConfirmMake({ open, what, steps, credits, balance, note, children, yes, busy, onYes, onClose }: ConfirmMakeProps) {
  const short = credits > balance;
  return (
    <Modal open={open} onClose={onClose} title={what} size={children ? "lg" : "md"}>
      <div className="space-y-4 text-xs">
        {children}
        <div>
          <p className="mb-2 font-semibold text-foreground">What happens</p>
          <ol className="space-y-2">
            {steps.map((s, i) => (
              <li key={s.id} className="panel flex items-center justify-between gap-3 !p-3">
                <span className="text-foreground">
                  {i + 1}. {s.label}
                </span>
                <span className="shrink-0 text-muted-foreground">{s.cost}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="panel space-y-1 !p-3">
          <p className="flex justify-between gap-3">
            <span className="font-semibold text-foreground">This costs about</span>
            <span className="font-semibold text-primary">{creditsText(credits)}</span>
          </p>
          <p className="flex justify-between gap-3 text-muted-foreground">
            <span>It takes</span>
            <span>{aboutTime(totalSecondsOf(steps))}</span>
          </p>
          <p className="flex justify-between gap-3 text-muted-foreground">
            <span>You have</span>
            <span>{creditsText(balance)}</span>
          </p>
        </div>

        {note && <p className="text-muted-foreground">{note}</p>}
        <p className="text-muted-foreground">You can press Stop while it works. You pay only for what was made.</p>
        {short && (
          <p role="alert" className="panel !bg-destructive/10 !p-3 text-destructive">
            There are not enough credits for this.
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy} className="min-h-[40px]">
            Not now
          </Button>
          <Button type="button" onClick={onYes} loading={busy} disabled={short} className="min-h-[40px]">
            {yes}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
