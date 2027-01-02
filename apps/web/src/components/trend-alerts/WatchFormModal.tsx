"use client";

import { useEffect, useState, useTransition } from "react";
import { Plus, X, Coins, AlertCircle } from "lucide-react";
import { WATCH_FREQUENCIES, WATCH_LIMITS, WATCH_SOURCES, creditsText } from "@growth-os/shared";
import type { Brand, TrendWatch } from "@growth-os/db";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  createWatchAction,
  estimateWatchAction,
  updateWatchAction,
} from "@/app/(app)/trend-alerts/actions";
import { Chip } from "./Chip";
import { formatFrequency, SOURCE_HINTS, STRICTNESS, WORKING_SOURCES } from "./watch-utils";

interface WatchFormModalProps {
  open: boolean;
  onClose: () => void;
  brands: Brand[];
  defaultBrandId: string;
  editingWatch?: TrendWatch | null;
  /** Topics from each brand's newest intelligence report: one click adds one as a keyword. */
  suggestedKeywordsByBrand?: Record<string, string[]>;
  onSaved: (watchId: string) => void;
}

interface EstimateResult {
  checksPerMonth: number;
  typical: number;
  max: number;
  willStopAtBudget: boolean;
  searchCredits: number;
  budgetLastsDays: number;
}

const INPUT_CLASS = "input w-full";

function TagListInput({
  id,
  label,
  hint,
  items,
  max,
  placeholder,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  items: string[];
  max: number;
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  function addItem(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (items.length >= max || items.includes(trimmed)) {
      setDraft("");
      return;
    }
    onChange([...items, trimmed]);
    setDraft("");
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold text-foreground">
          {label}
        </label>
        <span className="text-xs text-muted-foreground">
          {items.length} / {max}
        </span>
      </div>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              addItem(draft);
            }
          }}
          disabled={items.length >= max}
          placeholder={placeholder}
          className={INPUT_CLASS}
        />
        <button
          type="button"
          onClick={() => addItem(draft)}
          disabled={items.length >= max || !draft.trim()}
          aria-label={`Add ${label.toLowerCase()}`}
          className="btn-ghost min-h-[40px] min-w-[40px] !px-3 text-xs disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {items.map((item) => (
            <span
              key={item}
              className="panel inline-flex items-center gap-1 !rounded-full !p-0 px-2.5 py-1 text-xs text-foreground"
            >
              <span className="max-w-[220px] truncate">{item}</span>
              <button
                type="button"
                onClick={() => onChange(items.filter((x) => x !== item))}
                aria-label={`Remove ${item}`}
                className="rounded-full p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function WatchFormModal({
  open,
  onClose,
  brands,
  defaultBrandId,
  editingWatch,
  suggestedKeywordsByBrand = {},
  onSaved,
}: WatchFormModalProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [brandId, setBrandId] = useState(defaultBrandId);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [excludes, setExcludes] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>(["Google News"]);
  const [rssFeeds, setRssFeeds] = useState<string[]>([]);
  const [region, setRegion] = useState("US");
  const [lookbackHours, setLookbackHours] = useState(48);
  const [relevanceThreshold, setRelevanceThreshold] = useState(60);
  const [frequencyMinutes, setFrequencyMinutes] = useState<number>(60);
  const [monthlyBudgetCredits, setMonthlyBudgetCredits] = useState<number>(100);
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editingWatch) {
      setBrandId(editingWatch.brand_id);
      setName(editingWatch.name);
      setDescription(editingWatch.description ?? "");
      setKeywords(editingWatch.keywords ?? []);
      setExcludes(editingWatch.excludes ?? []);
      setSources(
        editingWatch.sources?.filter((s) => WORKING_SOURCES.has(s)).length
          ? editingWatch.sources.filter((s) => WORKING_SOURCES.has(s))
          : ["Google News"],
      );
      setRssFeeds(editingWatch.rss_feeds ?? []);
      setRegion(editingWatch.region ?? "US");
      setLookbackHours(editingWatch.lookback_hours ?? 48);
      setRelevanceThreshold(editingWatch.relevance_threshold ?? 60);
      setFrequencyMinutes(editingWatch.frequency_minutes ?? 60);
      setMonthlyBudgetCredits(editingWatch.monthly_budget_credits ?? 100);
    } else {
      setBrandId(defaultBrandId);
      setName("");
      setDescription("");
      setKeywords([]);
      setExcludes([]);
      setSources(["Google News"]);
      setRssFeeds([]);
      setRegion("US");
      setLookbackHours(48);
      setRelevanceThreshold(60);
      setFrequencyMinutes(60);
      setMonthlyBudgetCredits(100);
    }
  }, [open, editingWatch, defaultBrandId]);

  useEffect(() => {
    if (!open) return;
    const validBudget = Number.isFinite(monthlyBudgetCredits)
      ? Math.min(10000, Math.max(1, Math.round(monthlyBudgetCredits)))
      : 1;
    let cancelled = false;
    const timer = setTimeout(() => {
      void estimateWatchAction({
        frequencyMinutes: frequencyMinutes as 30 | 60 | 120 | 240 | 720 | 1440,
        monthlyBudgetCredits: validBudget,
        sources: sources as Array<(typeof WATCH_SOURCES)[number]>,
        keywordCount: keywords.length,
      }).then((res) => {
        if (!cancelled && res.ok) {
          setEstimate(res.data);
        }
      });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, frequencyMinutes, monthlyBudgetCredits, sources, keywords.length]);

  function toggleSource(src: string) {
    if (!WORKING_SOURCES.has(src)) return;
    setSources((prev) =>
      prev.includes(src) ? prev.filter((s) => s !== src) : [...prev, src],
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (!name.trim()) {
      setErrorMsg("Give this watch a name.");
      return;
    }
    if (keywords.length === 0) {
      setErrorMsg("Add at least one keyword to track.");
      return;
    }
    if (sources.length === 0) {
      setErrorMsg("Select at least one working source.");
      return;
    }
    if (!Number.isFinite(monthlyBudgetCredits) || monthlyBudgetCredits < 1) {
      setErrorMsg("Monthly budget must be at least 1 credit.");
      return;
    }

    startTransition(async () => {
      const payload = {
        name: name.trim(),
        description: description.trim() || undefined,
        keywords,
        excludes,
        sources: sources as Array<(typeof WATCH_SOURCES)[number]>,
        rssFeeds,
        region: region.trim().toUpperCase() || "US",
        lookbackHours: Math.min(168, Math.max(6, Math.round(lookbackHours))),
        relevanceThreshold: Math.min(100, Math.max(0, Math.round(relevanceThreshold))),
        frequencyMinutes: frequencyMinutes as 30 | 60 | 120 | 240 | 720 | 1440,
        monthlyBudgetCredits: Math.min(10000, Math.max(1, Math.round(monthlyBudgetCredits))),
      };

      if (editingWatch) {
        const res = await updateWatchAction({
          watchId: editingWatch.id,
          ...payload,
        });
        if (!res.ok) {
          setErrorMsg(res.error.message);
          return;
        }
        notify("Watch updated", "success");
        onSaved(editingWatch.id);
        onClose();
      } else {
        const res = await createWatchAction({
          brandId,
          ...payload,
        });
        if (!res.ok) {
          setErrorMsg(res.error.message);
          return;
        }
        notify("Watch created", "success");
        onSaved(res.data.watchId);
        onClose();
      }
    });
  }

  const strictness = STRICTNESS.find((s) => s.value === relevanceThreshold);
  const label = "text-xs font-semibold text-foreground";
  const help = "text-xs text-muted-foreground";

  return (
    <Modal open={open} onClose={onClose} title={editingWatch ? "Edit watch item" : "New watch item"} size="2xl">
      <form onSubmit={handleSubmit} className="max-h-[75vh] overflow-y-auto pr-1">
        {errorMsg && (
          <div role="alert" className="panel mb-4 flex items-start gap-2 !bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-x-7 gap-y-4 lg:grid-cols-3">
          {/* What to watch */}
          <div className="space-y-3">
            {!editingWatch && brands.length > 1 && (
              <div className="space-y-1.5">
                <label htmlFor="watch-brand" className={label}>
                  Brand
                </label>
                <select id="watch-brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} className={INPUT_CLASS}>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor="watch-name" className={label}>
                Name <span className="text-destructive">*</span>
              </label>
              <input id="watch-name" type="text" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="AI automation competitors" className={INPUT_CLASS} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="watch-desc" className={label}>
                What counts, and what does not
              </label>
              <textarea
                id="watch-desc"
                rows={5}
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Launches, pricing changes and customer reactions for AI automation tools. Not funding or hiring news."
                className="input w-full"
              />
              <p className={help}>The AI judges relevance against this, so be specific. Keywords only decide what gets collected.</p>
            </div>
        <TagListInput
              id="watch-keywords"
              label="Keywords (at least 1, up to 10)"
              items={keywords}
              max={10}
              placeholder="Type a keyword and press Enter"
              onChange={setKeywords}
            />
            {(() => {
              const suggestions = (suggestedKeywordsByBrand[brandId] ?? []).filter((s) => !keywords.some((k) => k.toLowerCase() === s.toLowerCase()));
              if (suggestions.length === 0 || keywords.length >= 10) return null;
              return (
                <div className="space-y-1.5" aria-label="Keyword suggestions from your Intelligence report">
                  <p className="text-xs text-muted-foreground">From your Intelligence report. Click to add:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setKeywords((prev) => (prev.length < 10 ? [...prev, s] : prev))}
                        className="badge !normal-case transition-colors hover:bg-primary/25"
                      >
                        <Plus className="h-3 w-3" /> {s}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            <TagListInput
              id="watch-excludes"
              label="Words to exclude (optional)"
              items={excludes}
              max={10}
              placeholder="Type a word to ignore and press Enter"
              onChange={setExcludes}
            />
          </div>

          {/* Where to look */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <span className={`block ${label}`}>Sources</span>
              {WATCH_SOURCES.filter((src) => WORKING_SOURCES.has(src)).map((src) => (
                <label key={src} className="flex cursor-pointer items-start gap-2 text-sm">
                  <input type="checkbox" checked={sources.includes(src)} onChange={() => toggleSource(src)} className="mt-1 h-4 w-4 accent-primary" />
                  <span>
                    <span className="font-medium text-foreground">{src}</span>
                    <span className={`block ${help}`}>{SOURCE_HINTS[src]}</span>
                  </span>
                </label>
              ))}
            </div>
            {sources.includes("RSS") && (
              <TagListInput id="watch-rss" label="RSS feed addresses (up to 5)" hint="Full https:// or http:// feed addresses." items={rssFeeds} max={5} placeholder="https://example.com/feed.xml" onChange={setRssFeeds} />
            )}
            <div className="space-y-1.5">
              <span className={`block ${label}`}>How strict should relevance be?</span>
              <div className="flex flex-wrap gap-2">
                {STRICTNESS.map((s) => (
                  <Chip key={s.value} active={relevanceThreshold === s.value} onClick={() => setRelevanceThreshold(s.value)}>
                    {s.label}
                  </Chip>
                ))}
              </div>
              <p className={help}>{strictness?.hint ?? `Custom: ${relevanceThreshold}% relevance or more.`}</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="watch-budget" className={label}>
                Monthly budget (credits) <span className="text-destructive">*</span>
              </label>
              <input id="watch-budget" type="number" required min={1} max={10000} value={monthlyBudgetCredits} onChange={(e) => setMonthlyBudgetCredits(Number(e.target.value))} className={INPUT_CLASS} />
            </div>
          </div>

          {/* When, and what it costs */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="watch-frequency" className={label}>
                  How often
                </label>
                <select id="watch-frequency" value={frequencyMinutes} onChange={(e) => setFrequencyMinutes(Number(e.target.value))} className={INPUT_CLASS}>
                  {WATCH_FREQUENCIES.map((freq) => (
                    <option key={freq} value={freq}>
                      {formatFrequency(freq)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="watch-lookback" className={label}>
                  How far back
                </label>
                <select id="watch-lookback" value={lookbackHours} onChange={(e) => setLookbackHours(Number(e.target.value))} className={INPUT_CLASS}>
                  {[...new Set([6, 24, 48, 72, 168, lookbackHours])]
                    .sort((a, b) => a - b)
                    .map((h) => (
                      <option key={h} value={h}>
                        {h < 48 ? `${h} hours` : h % 24 === 0 ? `${h / 24} days` : `${h} hours`}
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="watch-region" className={label}>
                Region (2-letter country code)
              </label>
              <input id="watch-region" type="text" maxLength={2} list="watch-regions" value={region} onChange={(e) => setRegion(e.target.value.toUpperCase())} placeholder="US" className={INPUT_CLASS} />
              <datalist id="watch-regions">
                <option value="US">United States</option>
                <option value="IN">India</option>
                <option value="GB">United Kingdom</option>
                <option value="AE">United Arab Emirates</option>
                <option value="AU">Australia</option>
                <option value="CA">Canada</option>
                <option value="SG">Singapore</option>
                <option value="DE">Germany</option>
              </datalist>
              <p className={help}>Applies to Google News and web search.</p>
            </div>
        {estimate && (
              <div className="panel flex items-start gap-2.5 !bg-primary/10 p-3 text-xs text-foreground">
                <Coins className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
                <div>
                  <p className="font-semibold">
                    About {creditsText(estimate.typical)} a month, at most {creditsText(estimate.max)}. It stops at your
                    budget.
                  </p>
                  <p className="mt-0.5 text-muted-foreground">
                    {estimate.searchCredits > 0
                      ? `Up to ${estimate.checksPerMonth} checks/month. Reddit, Web and YouTube cost about ${creditsText(estimate.searchCredits)} on every check and search your first ${WATCH_LIMITS.keywords} keywords.`
                      : `Up to ${estimate.checksPerMonth} checks/month. Checks that find nothing new cost 0 credits.`}
                  </p>
                  {estimate.searchCredits > 0 && estimate.budgetLastsDays < 30 && (
                    <p className="mt-1 font-medium text-destructive">
                      This budget lasts about {estimate.budgetLastsDays} day{estimate.budgetLastsDays === 1 ? "" : "s"}.
                      Check less often or raise the budget to cover the month.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-5">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isPending} className="min-h-[40px]">
            Cancel
          </Button>
          <Button type="submit" loading={isPending} className="min-h-[40px]">
            {editingWatch ? "Save changes" : "Create watch item"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
