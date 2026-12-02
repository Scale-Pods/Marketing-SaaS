"use client";

import { useState } from "react";
import { Clock, Coins, ShieldCheck } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";

interface VideoCostModalProps {
  open: boolean;
  onClose: () => void;
  shotCount: number;
  totalSeconds: number;
  estimate: { credits: number; usd: number; inr: number } | null;
  busy?: boolean;
  onConfirm: (strategy: "shot_by_shot" | "all_at_once") => void;
}

export function VideoCostModal({
  open,
  onClose,
  shotCount,
  totalSeconds,
  estimate,
  busy,
  onConfirm,
}: VideoCostModalProps) {
  const [strategy, setStrategy] = useState<"shot_by_shot" | "all_at_once">(
    "shot_by_shot",
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Confirm AI video generation"
      size="md"
    >
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-glass-border bg-panel/60 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <Coins className="h-4 w-4 text-primary" />
              Estimated price
            </span>
            <span className="font-mono font-bold text-primary">
              {estimate
                ? `${estimate.credits} credits ($${estimate.usd.toFixed(2)} / \u20B9${estimate.inr.toLocaleString()})`
                : "Calculated when connected"}
            </span>
          </div>

          <div className="flex items-center justify-between text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              Estimated time ({shotCount} shots, {totalSeconds}s)
            </span>
            <span>About {shotCount * 20}s</span>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary/10 p-3 text-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <div>
            <p className="font-semibold">One video can never cost more than $5.</p>
            <p className="mt-0.5 text-muted-foreground">
              Finished shots are reused for free if you regenerate or adjust later.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <span className="block font-semibold text-foreground">
            Generation mode
          </span>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-glass-border bg-panel/50 p-3">
            <input
              type="radio"
              name="video-strategy"
              checked={strategy === "shot_by_shot"}
              onChange={() => setStrategy("shot_by_shot")}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <div>
              <p className="font-semibold text-foreground">Shot by shot</p>
              <p className="text-muted-foreground">
                Preview and approve each shot before generating the next.
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-glass-border bg-panel/50 p-3">
            <input
              type="radio"
              name="video-strategy"
              checked={strategy === "all_at_once"}
              onChange={() => setStrategy("all_at_once")}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <div>
              <p className="font-semibold text-foreground">All at once</p>
              <p className="text-muted-foreground">
                Generate all {shotCount} shots in parallel.
              </p>
            </div>
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-glass-border pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
            className="min-h-[40px]"
          >
            Cancel
          </Button>
          <Button
            type="button"
            loading={busy}
            onClick={() => onConfirm(strategy)}
            className="min-h-[40px]"
          >
            Start generation
          </Button>
        </div>
      </div>
    </Modal>
  );
}
