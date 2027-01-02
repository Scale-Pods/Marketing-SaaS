"use client";

import { clsx } from "clsx";
import { DESIGN_CHOICES, DESIGN_LABEL, DESIGN_MODELS, creditsText, type DesignChoice } from "@growth-os/shared";

interface PictureChoicesProps {
  design: DesignChoice;
  onDesign: (d: DesignChoice) => void;
  model: string;
  onModel: (id: string) => void;
  /** The credits for this picture with a model; null: it cannot be used here. */
  priceOf: (modelId: string) => number | null;
  /** The name of the chosen model when it is not one of the three with a sample. */
  otherLabel?: string;
}

/** The layout and the picture model, each with a sample of what it gives, chosen just before the picture is made. */
export function PictureChoices({ design, onDesign, model, onModel, priceOf, otherLabel }: PictureChoicesProps) {
  const models = DESIGN_MODELS.filter((m) => priceOf(m.id) !== null);
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 font-semibold text-foreground">Design</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {DESIGN_CHOICES.map((d) => (
            <Choice key={d} active={design === d} onClick={() => onDesign(d)} sample={`/create-samples/layout-${d}.jpg`} label={DESIGN_LABEL[d].label} note={DESIGN_LABEL[d].about} />
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 font-semibold text-foreground">Picture model</legend>
        <div className="grid grid-cols-3 gap-2">
          {models.map((m) => (
            <Choice key={m.id} active={model === m.id} onClick={() => onModel(m.id)} sample={`/create-samples/model-${m.id}.jpg`} label={m.label} note={creditsText(priceOf(m.id)!)} />
          ))}
        </div>
        {otherLabel && <p className="mt-2 text-muted-foreground">Chosen in More settings: {otherLabel}.</p>}
      </fieldset>
      <p className="text-muted-foreground">The samples show the style only. Yours is made with your topic, colours, fonts and logo.</p>
      {model.startsWith("gpt-") && <p className="text-muted-foreground">OpenAI charges by what it uses. The price shown is the most it can cost, and it is usually much less.</p>}
    </div>
  );
}

function Choice({ active, onClick, sample, label, note }: { active: boolean; onClick: () => void; sample: string; label: string; note: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx("panel flex flex-col gap-1.5 !p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", active ? "ring-2 ring-primary" : "hover:bg-fill-secondary")}
    >
      <img src={sample} alt="" loading="lazy" className="aspect-[4/5] w-full rounded-lg bg-fill-tertiary object-cover" />
      <span className="font-semibold leading-tight text-foreground">{label}</span>
      <span className="text-[11px] leading-snug text-muted-foreground">{note}</span>
    </button>
  );
}
