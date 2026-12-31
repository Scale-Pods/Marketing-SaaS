"use client";

import { Check } from "lucide-react";
import { clsx } from "clsx";
import { creditsText, type AiChoiceId, type AiOption } from "@growth-os/shared";

/** Which AI writes it, each with its price. With only one to pick, there is nothing to ask. */
export function AiPicker({ options, value, onChange, disabled = false }: { options: AiOption[]; value: AiChoiceId; onChange: (id: AiChoiceId) => void; disabled?: boolean }) {
  if (options.length < 2) return null;
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="text-xs font-semibold text-foreground">Which AI should write it?</legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 135px), 1fr))" }}>
        {options.map((o) => {
          const on = o.id === value;
          return (
            <label
              key={o.id}
              className={clsx("panel relative flex cursor-pointer flex-col gap-0.5 !p-3 transition-colors focus-within:ring-2 focus-within:ring-primary hover:bg-fill-secondary", on && "ring-2 ring-primary", disabled && "cursor-not-allowed opacity-60")}
            >
              <input type="radio" name="ai-choice" value={o.id} checked={on} onChange={() => onChange(o.id)} className="sr-only" />
              <span className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground">
                {o.label}
                {on && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
              </span>
              <span className="text-[11px] leading-snug text-muted-foreground">{o.name ?? o.note}</span>
              <span className="mt-1 text-xs font-medium text-primary">About {creditsText(o.about)}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The price of the picked AI, in words. */
export const aiPriceText = (o: AiOption): string => (o.most > o.about ? `About ${creditsText(o.about)}, never more than ${o.most}` : `About ${creditsText(o.about)}`);
