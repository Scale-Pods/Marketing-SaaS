"use client";

import { useState } from "react";
import { clsx } from "clsx";
import { PLATFORM_LIMITS, YOUTUBE_TITLE_MAX, fullCaption, type PostWords, type StudioPlatformId } from "@growth-os/shared";
import { PlatformBadge } from "@/components/ui/PlatformBadge";

/** The words of one post while they are being edited; hashtags as typed. */
export interface PostDraft {
  platform: StudioPlatformId;
  hook: string;
  body: string;
  cta: string;
  hashtags: string;
}

interface Written extends PostWords {
  platform: StudioPlatformId;
}

const draftOf = (platform: StudioPlatformId, w: PostWords): PostDraft => ({ platform, hook: w.hook ?? "", body: w.body ?? "", cta: w.cta ?? "", hashtags: (w.hashtags ?? []).join(" ") });

/** The main post and every version of it, ready to edit. */
export const draftsOf = (platform: StudioPlatformId, copy: PostWords | null | undefined, versions: readonly Written[] | null | undefined): PostDraft[] => [draftOf(platform, copy ?? {}), ...(versions ?? []).map((v) => draftOf(v.platform, v))];

const typedHashtags = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#+/, ""))
    .filter(Boolean)
    .map((t) => `#${t}`);

/** What the server takes. `full`: with an opening line and a call to action of their own. */
export function wordsOf(d: PostDraft, full: boolean) {
  return { body: d.body.trim(), hashtags: typedHashtags(d.hashtags), ...(full && { hook: d.hook.trim(), cta: d.cta.trim() }) };
}
export const versionsOf = (drafts: readonly PostDraft[], full: boolean) => drafts.slice(1).map((d) => ({ platform: d.platform, ...wordsOf(d, full) }));

/** One tab for each platform. Nothing is shown for a post with one platform. */
export function PlatformTabs({ platforms, value, onChange, warn }: { platforms: readonly StudioPlatformId[]; value: StudioPlatformId; onChange: (p: StudioPlatformId) => void; warn?: (p: StudioPlatformId) => boolean }) {
  if (platforms.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Platform">
      {platforms.map((p) => (
        <button
          key={p}
          type="button"
          role="tab"
          aria-selected={value === p}
          onClick={() => onChange(p)}
          className={clsx("relative rounded-full border-2 p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", value === p ? "border-primary" : "border-border opacity-70 hover:opacity-100")}
        >
          <PlatformBadge platform={p} />
          {warn?.(p) && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-destructive" title="Too long" />}
        </button>
      ))}
    </div>
  );
}

const lengthOf = (d: PostDraft, full: boolean) => fullCaption(wordsOf(d, full)).length;
const field = "block space-y-1.5 text-xs font-semibold text-foreground";

interface PlatformWordsProps {
  drafts: PostDraft[];
  onChange: (next: PostDraft[]) => void;
  /** With an opening line and a call to action; otherwise only the text and hashtags. */
  full?: boolean;
  disabled?: boolean;
}

/** The text of the post on each platform, with how much of that platform's limit is used. */
export function PlatformWords({ drafts, onChange, full = false, disabled }: PlatformWordsProps) {
  const [shown, setShown] = useState<StudioPlatformId>(drafts[0]!.platform);
  const draft = drafts.find((d) => d.platform === shown) ?? drafts[0]!;
  const limit = PLATFORM_LIMITS[draft.platform].captionMax;
  const used = lengthOf(draft, full);
  const over = used > limit;
  const set = (patch: Partial<PostDraft>) => onChange(drafts.map((d) => (d.platform === draft.platform ? { ...d, ...patch } : d)));

  return (
    <div className="space-y-4">
      <PlatformTabs platforms={drafts.map((d) => d.platform)} value={draft.platform} onChange={setShown} warn={(p) => lengthOf(drafts.find((d) => d.platform === p)!, full) > PLATFORM_LIMITS[p].captionMax} />
      {full && (
        <label className={field}>
          Hook
          <input value={draft.hook} maxLength={300} disabled={disabled} onChange={(e) => set({ hook: e.target.value })} className="input w-full font-normal" />
        </label>
      )}
      <label className={field}>
        {full ? "Body" : "Post text"}
        <textarea rows={4} maxLength={full ? 3000 : 2200} value={draft.body} disabled={disabled} onChange={(e) => set({ body: e.target.value })} className="input w-full font-normal" />
      </label>
      {full && (
        <label className={field}>
          Call to action
          <input value={draft.cta} maxLength={300} disabled={disabled} onChange={(e) => set({ cta: e.target.value })} className="input w-full font-normal" />
        </label>
      )}
      <label className={field}>
        Hashtags
        <input value={draft.hashtags} disabled={disabled} onChange={(e) => set({ hashtags: e.target.value })} placeholder="#marketing #growth" className="input w-full font-normal" />
      </label>
      <p className={clsx("text-xs", over ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
        {used.toLocaleString("en-US")} of {limit.toLocaleString("en-US")} characters on {PLATFORM_LIMITS[draft.platform].label}.
        {over && " Shorten it, or it cannot be posted there."}
        {draft.platform === "youtube" && ` The first line is the title: keep it under ${YOUTUBE_TITLE_MAX}.`}
      </p>
    </div>
  );
}

/** The finished text, to read. */
export function PostText({ words }: { words: PostWords }) {
  const text = fullCaption(words);
  if (!text) return null;
  return (
    <div className="panel !p-3 text-xs">
      <p className="mb-1 font-semibold text-foreground">Post text</p>
      <p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">{text}</p>
    </div>
  );
}
