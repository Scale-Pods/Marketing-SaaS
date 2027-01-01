"use client";

import { useState, useTransition } from "react";
import { Image as ImageIcon, Trash2, Upload, X } from "lucide-react";
import { clsx } from "clsx";
import { BRAND_LOOK_ID, LOOK_TEXT_MAX, OWN_LOOK_ID, STUDIO_STYLES, type StudioRatio } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { Chip } from "@/components/trend-alerts/Chip";
import { uploadBrandFile } from "@/lib/client/upload";
import { deleteLookAction } from "@/app/(app)/studio/actions";
import { StudioLookPicker } from "./StudioLookPicker";

/** A look this workspace kept. */
export interface SavedLook {
  key: string;
  label: string;
  ratio: StudioRatio;
  madeOfWords: boolean;
  example: string | null;
}

/** What was chosen: a look from the gallery or a saved one by its id, or "own" with what was typed and shown. */
export interface LookChoice {
  styleId: string;
  text: string;
  reference: { key: string; preview: string } | null;
}

type Tab = "brand" | "describe" | "examples" | "saved";

interface LookCardProps {
  value: LookChoice;
  onChange: (next: LookChoice) => void;
  /** A gallery or saved look was clicked: its usual shape. */
  onShape: (ratio: StudioRatio) => void;
  brandId: string;
  saved: SavedLook[];
  canDelete: boolean;
  /** Whether the chosen model can look at an example picture. */
  takesPicture: boolean;
  onBusy: (busy: boolean) => void;
  onDeleted: () => void;
  /** Offer the brand's own look first. */
  brandLook?: boolean;
  /** Why no example picture can be added, when it is not the model. */
  noPicture?: string;
}

/** How the picture should look: in your own words, from a picture you show, from the gallery, or a look you kept. */
export function LookCard({ value, onChange, onShape, brandId, saved, canDelete, takesPicture, onBusy, onDeleted, brandLook, noPicture }: LookCardProps) {
  const { notify } = useToast();
  const [tab, setTab] = useState<Tab>(value.styleId === BRAND_LOOK_ID ? "brand" : "describe");
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<SavedLook | null>(null);
  const [isPending, startTransition] = useTransition();

  // The gallery and the saved looks start with nothing picked, so looking around changes nothing.
  const open = (next: Tab) => {
    setTab(next);
    if (next === "brand") onChange({ ...value, styleId: BRAND_LOOK_ID, reference: null });
    if (next === "describe") onChange({ ...value, styleId: OWN_LOOK_ID });
  };

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    onBusy(true);
    try {
      const up = await uploadBrandFile("reference-image", file, brandId);
      onChange({ ...value, styleId: OWN_LOOK_ID, reference: { key: up.key, preview: URL.createObjectURL(file) } });
    } catch (e) {
      notify(e instanceof Error ? e.message : "The upload did not finish.", "error");
    } finally {
      setUploading(false);
      onBusy(false);
    }
  }

  function remove(look: SavedLook) {
    startTransition(async () => {
      const res = await deleteLookAction({ styleKey: look.key });
      setDeleting(null);
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      if (value.styleId === look.key) onChange({ ...value, styleId: OWN_LOOK_ID });
      notify("Look deleted", "success");
      onDeleted();
    });
  }

  const picked = value.styleId === OWN_LOOK_ID ? null : (STUDIO_STYLES.find((s) => s.id === value.styleId)?.label ?? saved.find((s) => s.key === value.styleId)?.label);

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">Look</h3>
        {picked && <span className="text-xs text-muted-foreground">Picked: {picked}</span>}
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Look">
        {brandLook && (
          <Chip role="tab" active={tab === "brand"} onClick={() => open("brand")}>
            Your brand
          </Chip>
        )}
        <Chip role="tab" active={tab === "describe"} onClick={() => open("describe")}>
          Describe it
        </Chip>
        <Chip role="tab" active={tab === "examples"} onClick={() => open("examples")}>
          Examples
        </Chip>
        {saved.length > 0 && (
          <Chip role="tab" active={tab === "saved"} onClick={() => open("saved")}>
            Saved ({saved.length})
          </Chip>
        )}
      </div>

      {tab === "brand" && <p className="text-xs text-muted-foreground">Your colours, your notes on pictures and the looks you approved before. Each idea says how its picture would look.</p>}

      {tab === "describe" && (
        <div className="space-y-3">
          <textarea
            aria-label="Describe the look"
            rows={2}
            maxLength={LOOK_TEXT_MAX}
            value={value.text}
            onChange={(e) => onChange({ ...value, styleId: OWN_LOOK_ID, text: e.target.value })}
            placeholder="e.g. Warm film photo, morning light, lots of empty space. Leave it empty and we choose a look that fits."
            className="input w-full"
          />
          {takesPicture ? (
            <div className="flex flex-wrap items-center gap-3">
              {value.reference ? (
                <div className="relative h-20 w-20">
                  <img src={value.reference.preview} alt="Your example" className="h-20 w-20 rounded-lg object-cover" />
                  <button type="button" onClick={() => onChange({ ...value, reference: null })} aria-label="Remove the example picture" className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-white">
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <label className="btn-ghost inline-flex cursor-pointer items-center gap-1.5 text-xs">
                  <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : "Show an example picture"}
                  <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={(e) => void upload(e.target.files?.[0])} className="sr-only" />
                </label>
              )}
              <span className="text-xs text-muted-foreground">We copy its look, not what is in it.</span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{noPicture ?? "The model you picked cannot look at an example picture."}</p>
          )}
        </div>
      )}

      {tab === "examples" && (
        <StudioLookPicker
          value={value.styleId}
          onChange={(s) => {
            onChange({ ...value, styleId: s.id });
            onShape(s.defaultRatio);
          }}
        />
      )}

      {tab === "saved" && (
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
          {saved.map((s) => {
            const active = s.key === value.styleId;
            return (
              <div key={s.key} className={clsx("relative overflow-hidden rounded-xl border-2", active ? "border-primary bg-fill-secondary" : "border-border bg-fill-tertiary")}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    onChange({ ...value, styleId: s.key });
                    onShape(s.ratio);
                  }}
                  className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="flex aspect-[4/3] w-full items-center justify-center">{s.example ? <img src={s.example} alt="" loading="lazy" className="h-full w-full object-cover" /> : <ImageIcon className="h-5 w-5 text-muted-foreground" />}</div>
                  <div className="truncate px-2.5 py-2 text-xs font-semibold text-foreground">{s.label}</div>
                </button>
                {canDelete && (
                  <button type="button" onClick={() => setDeleting(s)} aria-label={`Delete the look ${s.label}`} className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this look?"
        message={`“${deleting?.label ?? ""}” is removed for everyone in the workspace. Posts made with it stay as they are.`}
        confirmLabel="Delete"
        destructive
        busy={isPending}
        onConfirm={() => deleting && remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </Card>
  );
}
