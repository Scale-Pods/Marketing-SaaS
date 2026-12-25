"use client";

import { Clock, Coins, ShieldCheck } from "lucide-react";
import { VIDEO_CEILING_USD, type VideoEstimate } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";

interface VideoCostModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** True when one part of a finished video is being made again. */
  redo: boolean;
  /** Shots that still have to be made (finished shots are free). */
  shotsToMake: number;
  totalShots: number;
  estimate: VideoEstimate | null;
  alreadySpentUsd: number;
  loading?: boolean;
  error?: string | null;
  busy?: boolean;
  onConfirm: () => void;
}

/** Shows the price of THIS run before anything is spent. The server runs exactly what is shown here. */
export function VideoCostModal({ open, onClose, title, redo, shotsToMake, totalShots, estimate, alreadySpentUsd, loading, error, busy, onConfirm }: VideoCostModalProps) {
  const blocked = !estimate || estimate.overCeiling || Boolean(error);
  return (
    <Modal open={open} onClose={onClose} title={title} size="md">
      <div className="space-y-4 text-xs">
        <div className="space-y-2 panel !p-3.5">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <Coins className="h-4 w-4 text-primary" />
              Price of this run
            </span>
            <span className="font-mono font-semibold text-primary">
              {loading
                ? "Calculating…"
                : estimate
                  ? `${estimate.credits} credits ($${estimate.totalUsd.toFixed(2)} / ₹${Math.round(estimate.inr).toLocaleString("en-IN")})`
                  : "Not available"}
            </span>
          </div>
          {estimate && (
            <p className="text-muted-foreground">
              {shotsToMake === 0
                ? estimate.totalUsd > 0
                  ? "Only the sound is made again. The shots stay as they are."
                  : "Every shot is already made, so only the final join is left. It costs nothing."
                : `${shotsToMake} of ${totalShots} shot${totalShots === 1 ? "" : "s"} to make: $${estimate.clipsUsd.toFixed(2)} for the clips${estimate.audioUsd > 0 ? ` and $${estimate.audioUsd.toFixed(2)} for the voiceover and music` : ""}.`}
            </p>
          )}
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              Time
            </span>
            <span>{estimate ? `About ${estimate.minutes} min (estimate)` : "—"}</span>
          </div>
        </div>

        <div className="flex items-start gap-2 panel !bg-primary/10 !p-3 text-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <div>
            <p className="font-semibold">One video can never cost more than ${VIDEO_CEILING_USD}.</p>
            <p className="mt-0.5 text-muted-foreground">
              {alreadySpentUsd > 0 ? `This video has already cost $${alreadySpentUsd.toFixed(2)}. ` : ""}
              Shots are made one after another and each finished shot is kept, so if something fails you only pay for what was made, and making the video again only makes what is missing.
            </p>
          </div>
        </div>

        {redo && <p className="text-muted-foreground">The video is rebuilt with the new take. If it cannot be made, your old one is kept.</p>}

        {estimate?.overCeiling && (
          <p role="alert" className="panel !bg-destructive/10 !p-3 text-destructive">
            This would take the video over the ${VIDEO_CEILING_USD} limit. Use fewer or shorter shots, or a lower quality.
          </p>
        )}
        {error && (
          <p role="alert" className="panel !bg-destructive/10 !p-3 text-destructive">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy} className="min-h-[40px]">
            Cancel
          </Button>
          <Button type="button" loading={busy} disabled={blocked || loading} onClick={onConfirm} className="min-h-[40px]">
            {estimate && estimate.totalUsd === 0 ? "Join the shots" : redo ? "Make the new take" : "Start making the video"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
