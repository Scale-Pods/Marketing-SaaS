"use client";

import { useContext, useState } from "react";
import { Image as ImageIcon, RefreshCw, Type } from "lucide-react";
import { CHANGE_LIMITS, creditsText, fullCaption, type PostWords } from "@growth-os/shared";
import { InChat } from "@/components/create/chat-context";
import { Button } from "@/components/ui/Button";

interface Tap {
  label: string;
  note: string;
}

interface ChangeBoxProps {
  /** One tap each, for the words. */
  wordTaps: readonly Tap[];
  wordCredits: number;
  onWords: (note: string, done: () => void) => void;
  /** Only where a picture can be changed. Credits null while the price is being read. */
  picture?: { taps: readonly Tap[]; credits: number | null; onChange: (note: string, done: () => void) => void };
  /** Another one made from the same description. */
  another?: { label: string; credits: number | null; run: () => void };
  disabled: boolean;
}

const chip = "min-h-[36px] rounded-full border border-border px-3 text-xs font-medium text-foreground transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50";
const price = (credits: number | null) => (credits === null ? "" : ` · ${creditsText(credits)}`);

/** Say what should change, or tap a ready change. Every button shows its price, and earlier versions are kept. */
export function ChangeBox({ wordTaps, wordCredits, onWords, picture, another, disabled }: ChangeBoxProps) {
  const [note, setNote] = useState("");
  const typed = note.trim();
  const inChat = useContext(InChat);
  const clear = () => setNote("");

  return (
    <section aria-label="Change it" className="panel space-y-3 !p-4">
      {inChat ? (
        <p className="text-xs text-muted-foreground">Tap a ready change, or type your own in the box below.</p>
      ) : (
        <label className="block space-y-1.5">
          <span className="text-sm font-semibold text-foreground">Change it</span>
          <textarea
            rows={2}
            value={note}
            maxLength={CHANGE_LIMITS.noteChars}
            disabled={disabled}
            onChange={(e) => setNote(e.target.value)}
            placeholder={picture ? "Say what to change, such as “shorter and warmer” or “a darker table”" : "Say what to change, such as “shorter and warmer”"}
            className="input w-full text-sm font-normal"
          />
        </label>
      )}
      {typed && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => onWords(typed, clear)} disabled={disabled} className="min-h-[40px]">
            <Type className="mr-1.5 h-4 w-4" /> Change the words{price(wordCredits)}
          </Button>
          {picture && (
            <Button variant="ghost" onClick={() => picture.onChange(typed, clear)} disabled={disabled || picture.credits === null} className="min-h-[40px]">
              <ImageIcon className="mr-1.5 h-4 w-4" /> Change the picture{price(picture.credits)}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {wordTaps.map((t) => (
          <button key={t.label} type="button" disabled={disabled} onClick={() => onWords(t.note, clear)} className={chip}>
            {t.label}
            {price(wordCredits)}
          </button>
        ))}
        {picture?.taps.map((t) => (
          <button key={t.label} type="button" disabled={disabled || picture.credits === null} onClick={() => picture.onChange(t.note, clear)} className={chip}>
            {t.label}
            {price(picture.credits)}
          </button>
        ))}
        {another && (
          <button type="button" disabled={disabled || another.credits === null} onClick={another.run} className={chip}>
            <RefreshCw className="mr-1 inline h-3.5 w-3.5" />
            {another.label}
            {price(another.credits)}
          </button>
        )}
      </div>
    </section>
  );
}

/** What the words were before each change. Bringing one back is free, and what is there now stays in the list. */
export function EarlierWords({ history, onBringBack, disabled }: { history: readonly { copy: PostWords; note: string; at: string }[]; onBringBack: (index: number) => void; disabled: boolean }) {
  if (history.length === 0) return null;
  return (
    <details className="text-xs">
      <summary className="min-h-[32px] cursor-pointer font-semibold text-primary">Earlier words ({history.length})</summary>
      <ul className="mt-2 space-y-2">
        {history
          .map((h, index) => ({ h, index }))
          .reverse()
          .map(({ h, index }) => (
            <li key={`${h.at}-${index}`} className="panel flex flex-col gap-2 !p-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-muted-foreground">Before: {h.note}</p>
                <p className="mt-1 line-clamp-2 whitespace-pre-line text-foreground">{fullCaption(h.copy)}</p>
              </div>
              <Button variant="ghost" onClick={() => onBringBack(index)} disabled={disabled} className="min-h-[36px] shrink-0">
                Bring back
              </Button>
            </li>
          ))}
      </ul>
    </details>
  );
}
