"use client";

import { useRef } from "react";
import { Paperclip, Send, Square, X } from "lucide-react";
import {
  ASK_LEVEL_LABELS, ASK_LIMITS, ASK_PROVIDER_LABELS, ASK_TIER_LABELS, creditsLabel, typicalCredits,
  type AskLevel, type AskProviderId, type AskTier,
} from "@growth-os/shared";
import { Spinner } from "@/components/ui/Spinner";
import type { ModelChoice } from "./types";

export interface Attached {
  key: string;
  name: string;
  size: number;
  contentType: string;
}

interface Props {
  models: ModelChoice[];
  model: ModelChoice;
  level: AskLevel;
  draft: string;
  files: Attached[];
  uploading: boolean;
  busy: boolean;
  canStop: boolean;
  chatChars: number;
  onDraft(value: string): void;
  onModel(id: string): void;
  onLevel(level: AskLevel): void;
  onAttach(files: File[]): void;
  onRemove(key: string): void;
  onSend(): void;
  onStop(): void;
}

const TIERS: AskTier[] = ["fast", "balanced", "best", "top"];

export function Composer(p: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const estimate = creditsLabel(typicalCredits(p.model.rates, p.level, p.chatChars + p.draft.length, p.files));
  const ready = !p.busy && !p.uploading && (p.draft.trim() !== "" || p.files.length > 0);
  const select = "input !w-auto max-w-[170px] !py-1 !text-xs";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-1.5">
      <div className="rounded-2xl border border-border bg-[var(--bg-card)] p-2">
        {(p.files.length > 0 || p.uploading) && (
          <ul className="flex flex-wrap gap-1 pb-1.5">
            {p.files.map((f) => (
              <li key={f.key} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px]">
                <span className="max-w-[180px] truncate">{f.name}</span>
                <button type="button" onClick={() => p.onRemove(f.key)} aria-label={`Remove ${f.name}`} className="text-muted-foreground hover:text-foreground">
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </li>
            ))}
            {p.uploading && (
              <li className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-muted-foreground">
                <Spinner /> Attaching…
              </li>
            )}
          </ul>
        )}
        <textarea
          value={p.draft}
          onChange={(e) => p.onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (ready) p.onSend();
            }
          }}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (pasted.length) {
              e.preventDefault();
              p.onAttach(pasted);
            }
          }}
          rows={Math.min(8, Math.max(2, p.draft.split("\n").length))}
          maxLength={ASK_LIMITS.maxQuestionChars}
          placeholder="Ask about your work, or ask for a draft"
          aria-label="Your question"
          className="w-full resize-none bg-transparent px-2 py-1 text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={picker}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,application/pdf"
            className="hidden"
            onChange={(e) => {
              p.onAttach([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <button type="button" onClick={() => picker.current?.click()} aria-label="Attach a picture or PDF" title="Attach a picture or PDF" className="btn-ghost !px-2 !py-1.5">
            <Paperclip className="h-4 w-4" aria-hidden />
          </button>
          <select aria-label="Model" value={p.model.id} onChange={(e) => p.onModel(e.target.value)} className={select}>
            {TIERS.filter((t) => p.models.some((m) => m.tier === t)).map((t) => (
              <optgroup key={t} label={ASK_TIER_LABELS[t]}>
                {p.models.filter((m) => m.tier === t).map((m) => (
                  <option key={m.id} value={m.id} title={ASK_PROVIDER_LABELS[m.provider as AskProviderId]}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <select aria-label="How hard it thinks" value={p.level} onChange={(e) => p.onLevel(e.target.value as AskLevel)} className={select}>
            {p.model.levels.map((l) => (
              <option key={l} value={l}>
                {ASK_LEVEL_LABELS[l]}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-muted-foreground">Usually {estimate}</span>
          {/* stays at the right edge, also when the row wraps */}
          <span className="ml-auto">
            {p.busy ? (
              <button type="button" onClick={p.onStop} disabled={!p.canStop} className="btn-ghost !py-1.5 text-xs">
                <Square className="h-3.5 w-3.5" aria-hidden /> Stop
              </button>
            ) : (
              <button type="button" onClick={p.onSend} disabled={!ready} className="btn-primary !py-1.5 text-xs">
                <Send className="h-3.5 w-3.5" aria-hidden /> Send
              </button>
            )}
          </span>
        </div>
      </div>
      <p className="px-2 text-[11px] text-muted-foreground">Answers can be wrong. Check anything important before you use it. It changes nothing unless you press a button on a card, and never approves or publishes.</p>
    </div>
  );
}
