"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Coins, Target, X } from "lucide-react";
import { clsx } from "clsx";
import { DEFAULT_AI_CHOICE, GOAL_METRICS, STRATEGY_GOALS, type AiChoiceId, type AiOption, type StrategyGoalId } from "@growth-os/shared";
import type { Brand, StrategyScope, TrendSignal } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { startStrategyAction } from "@/app/research/actions";
import { AiPicker, aiPriceText } from "@/components/ai/AiPicker";
import { Chip } from "@/components/trend-alerts/Chip";
import { CONTENT_TYPES, PLATFORM_OPTIONS, SCOPE_OPTIONS, localCalendarDate } from "./strategy-meta";

const RANGES = [
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 0, label: "All" },
] as const;

interface Props {
  onClose: () => void;
  brands: Brand[];
  defaultBrandId: string;
  signalsByBrand: Record<string, TrendSignal[]>;
  /** Trends picked on the Trends screen arrive ticked. */
  initialSignalIds: string[];
  /** The AIs to pick from, priced for each length of plan. */
  aiOptions: Record<StrategyScope, AiOption[]>;
}

export function GenerateStrategyModal({ onClose, brands, defaultBrandId, signalsByBrand, initialSignalIds, aiOptions }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [brandId, setBrandId] = useState(defaultBrandId);
  const [selected, setSelected] = useState<string[]>(initialSignalIds);
  const [range, setRange] = useState<number>(30);
  const [scope, setScope] = useState<StrategyScope>("week");
  const [platform, setPlatform] = useState<string>("");
  const [contentType, setContentType] = useState<string>("");
  const [goal, setGoal] = useState<StrategyGoalId | "">("");
  const [target, setTarget] = useState("");
  const metric = STRATEGY_GOALS.find((g) => g.id === goal)?.metric;
  const [ai, setAi] = useState<AiChoiceId>(DEFAULT_AI_CHOICE);
  const options = aiOptions[scope];
  const picked = options.find((o) => o.id === ai) ?? options[0]!;

  const all = signalsByBrand[brandId] ?? [];
  const since = range ? Date.now() - range * 86_400_000 : 0;
  const shown = all.filter((s) => Date.parse(s.created_at) >= since);
  const trends = all.filter((s) => selected.includes(s.id));
  const toggle = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 50 ? [...prev, id] : prev));

  function generate() {
    startTransition(async () => {
      const res = await startStrategyAction({
        brandId,
        scope,
        platform: platform || undefined,
        contentType: contentType || undefined,
        signalIds: trends.length ? trends.map((s) => s.id) : undefined,
        goal: goal || undefined,
        goalTarget: goal && Number(target) > 0 ? Number(target) : undefined,
        today: localCalendarDate(),
        ai: picked.id,
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Generating your strategy…", "success");
      router.push(`/strategy/${res.data.rowId}`);
    });
  }

  return (
    <Modal open onClose={onClose} title="Generate strategy" size="lg">
      <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-1">
        {brands.length > 1 && (
          <label className="block space-y-1.5 text-xs font-semibold text-foreground">
            Brand
            <select
              value={brandId}
              onChange={(e) => {
                setBrandId(e.target.value);
                setSelected([]);
              }}
              className="input w-full font-normal"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">From these trends</h3>
          {trends.length === 0 ? (
            <p className="text-xs text-muted-foreground">No trends picked. This will be a general strategy from your Business profile and Intelligence report.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {trends.map((s) => (
                <span key={s.id} className="badge !normal-case">
                  {s.topic.slice(0, 40)}
                  <button type="button" onClick={() => toggle(s.id)} aria-label={`Remove ${s.topic}`} className="hover:opacity-70">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">Pick trends</h3>
            <div className="flex gap-1.5">
              {RANGES.map((r) => (
                <Chip key={r.value} active={range === r.value} onClick={() => setRange(r.value)}>
                  {r.label}
                </Chip>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="text-xs text-muted-foreground">No trends in this range. Try a wider range, or run a scan on the Trends page first.</p>
          ) : (
            <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
              {shown.map((s) => {
                const checked = selected.includes(s.id);
                return (
                  <label key={s.id} className={clsx("panel flex cursor-pointer items-center gap-2.5 !p-2.5 text-sm", checked && "ring-1 ring-primary/60")}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(s.id)} className="h-4 w-4 accent-primary" />
                    <span className="badge shrink-0">{s.source}</span>
                    <span className="min-w-0 flex-1 truncate text-foreground">{s.topic}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{s.relevance_score}%</span>
                  </label>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">Scope</h3>
          <div className="grid grid-cols-3 gap-2">
            {SCOPE_OPTIONS.map((o) => (
              <button key={o.value} type="button" aria-pressed={scope === o.value} onClick={() => setScope(o.value)} className={clsx("panel px-3 py-2 text-left", scope === o.value && "ring-2 ring-primary")}>
                <div className="text-xs font-semibold text-foreground">{o.label}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{o.hint}</div>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">Main goal</h3>
          <div className="flex flex-wrap gap-2">
            <Chip active={goal === ""} onClick={() => setGoal("")}>
              Suggest one for me
            </Chip>
            {STRATEGY_GOALS.map((g) => (
              <Chip key={g.id} active={goal === g.id} onClick={() => setGoal(g.id)}>
                {g.label}
              </Chip>
            ))}
          </div>
          {metric && (
            <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Your target, if you have one
              <input type="text" inputMode="numeric" maxLength={9} value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))} placeholder="Leave empty" className="input w-32 !py-1.5 font-normal" />
              {GOAL_METRICS[metric].label}
            </label>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">Platform</h3>
          <div className="flex flex-wrap gap-2">
            {PLATFORM_OPTIONS.map((o) => (
              <Chip key={o.label} active={platform === o.value} onClick={() => setPlatform(o.value)}>
                {o.label}
              </Chip>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">Content type</h3>
          <div className="flex flex-wrap gap-2">
            {CONTENT_TYPES.map((o) => (
              <Chip key={o.label} active={contentType === o.value} onClick={() => setContentType(o.value)}>
                {o.label}
              </Chip>
            ))}
          </div>
        </section>

        <AiPicker options={options} value={picked.id} onChange={setAi} disabled={isPending} />

        <p className="text-[11px] text-muted-foreground">Each generation is kept separately. It never replaces your approved strategy until you approve it.</p>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="panel inline-flex items-center gap-1.5 !rounded-full px-3 py-1.5 text-xs font-medium text-primary">
            <Coins className="h-3.5 w-3.5" /> {aiPriceText(picked)}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" type="button" onClick={onClose} disabled={isPending}>
              Cancel
            </Button>
            <Button type="button" onClick={generate} loading={isPending}>
              <Target className="mr-1.5 h-4 w-4" /> Generate
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
