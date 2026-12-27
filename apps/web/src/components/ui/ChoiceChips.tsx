"use client";

/** One choice out of a few, shown as buttons. Real radio inputs underneath, so the keyboard and forms work as usual. */
export function ChoiceChips({ legend, name, options, value, onChange }: { legend: string; name: string; options: readonly { value: string; label: string }[]; value: string; onChange: (value: string) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={`panel flex min-h-[40px] cursor-pointer items-center !rounded-full !px-4 !py-2 text-xs font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary ${
              value === o.value ? "!bg-primary/15 text-foreground ring-1 ring-primary/70" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <input type="radio" name={name} value={o.value} required checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
