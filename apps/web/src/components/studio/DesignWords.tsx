"use client";

import { useState, useTransition } from "react";
import { Type } from "lucide-react";
import { DESIGN_LABEL, DESIGN_LAYOUTS, DESIGN_LIMITS, type PostDesign } from "@growth-os/shared";
import { updateStudioDesignAction } from "@/app/(app)/studio/actions";
import { Chip } from "@/components/trend-alerts/Chip";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

/** The words set on a designed picture. Changing them uses the same artwork, so it is free. */
export function DesignWords({ studioJobId, design, onStarted }: { studioJobId: string; design: PostDesign; onStarted: (jobId: string) => void }) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState<PostDesign>({ ...design, points: [0, 1, 2].map((i) => design.points[i] ?? "") });
  const set = (patch: Partial<PostDesign>) => setWords((w) => ({ ...w, ...patch }));

  function save() {
    startTransition(async () => {
      const res = await updateStudioDesignAction({ studioJobId, design: words });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Setting the words…", "success");
        onStarted(res.data.jobId);
      }
    });
  }

  if (!open) {
    return (
      <Button type="button" variant="ghost" onClick={() => setOpen(true)} className="min-h-[40px]">
        <Type className="mr-1.5 h-4 w-4" /> Change the words or layout on the picture (free)
      </Button>
    );
  }

  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold text-foreground">Words on the picture</h3>
      <div className="flex flex-wrap gap-2">
        {DESIGN_LAYOUTS.map((l) => (
          <Chip key={l} active={words.layout === l} onClick={() => set({ layout: l })}>
            {DESIGN_LABEL[l].label}
          </Chip>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Headline" value={words.headline} max={DESIGN_LIMITS.headline} onChange={(headline) => set({ headline })} />
        <Field label="Coloured words (copied from the headline)" value={words.accent} max={DESIGN_LIMITS.headline} onChange={(accent) => set({ accent })} />
        <Field label="Label above it" value={words.eyebrow} max={DESIGN_LIMITS.eyebrow} onChange={(eyebrow) => set({ eyebrow })} />
        <Field label="Line under it" value={words.subline} max={DESIGN_LIMITS.subline} onChange={(subline) => set({ subline })} />
        {words.layout !== "picture" &&
          words.points.map((p, i) => <Field key={i} label={`Point ${i + 1}`} value={p} max={DESIGN_LIMITS.point} onChange={(v) => set({ points: words.points.map((x, n) => (n === i ? v : x)) })} />)}
        <Field label="Button" value={words.button} max={DESIGN_LIMITS.button} onChange={(button) => set({ button })} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={isPending} className="min-h-[40px]">
          Close
        </Button>
        <Button type="button" onClick={save} loading={isPending} disabled={words.headline.trim().length < 2} className="min-h-[40px]">
          Update the picture
        </Button>
      </div>
    </Card>
  );
}

function Field({ label, value, max, onChange }: { label: string; value: string; max: number; onChange: (v: string) => void }) {
  return (
    <label className="block space-y-1 text-xs text-muted-foreground">
      {label}
      <input value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} className="input w-full text-sm" />
    </label>
  );
}
