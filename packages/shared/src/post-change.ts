/**
 * Changing a finished post by telling it what to change, with every earlier version kept. Shared by the screens, the
 * server and the worker. Pure rules, no database.
 */
import type { PlatformVersion, PostWords } from "./platform-versions";

export const CHANGE_LIMITS = {
  noteChars: 300,
  /** Earlier versions of the words that are kept. */
  history: 10,
  /** Pictures kept on one post (the database holds no more). */
  pictures: 8,
} as const;

/** What one tap asks for. "another" makes one more picture from the same description. */
export const WORD_TAPS = [
  { label: "Shorter", note: "Make the text shorter." },
  { label: "Friendlier", note: "Make it warmer and friendlier." },
  { label: "Add a question", note: "End with a question that invites people to reply." },
] as const;
export const SLIDE_TAPS = [
  { label: "Shorter", note: "Use fewer words on the slides." },
  { label: "Friendlier", note: "Make it warmer and friendlier." },
  { label: "Stronger cover", note: "Make the first slide's headline stop the scroll." },
] as const;
export const PICTURE_TAPS = [{ label: "Brighter", note: "Make the picture brighter and lighter." }] as const;

/** An earlier version of the words, and what was asked that replaced it. */
export interface EarlierWords {
  copy: PostWords;
  versions: PlatformVersion[];
  /** Slides only: the words on them. */
  outline?: unknown[];
  note: string;
  at: string;
}

export interface WordsNow {
  copy: PostWords;
  versions: PlatformVersion[];
  outline?: unknown[];
}

/** The history with this version added: the newest last, the oldest dropped when there is no room. */
export function remember(history: readonly EarlierWords[], now: WordsNow, note: string, at: string): EarlierWords[] {
  return [...history, { copy: now.copy, versions: now.versions, ...(now.outline && { outline: now.outline }), note: note.slice(0, CHANGE_LIMITS.noteChars), at }].slice(-CHANGE_LIMITS.history);
}

/** The saved posts belong to the platforms, not to the words: they stay when words change or come back. */
export function keepSaved(next: readonly PlatformVersion[], now: readonly PlatformVersion[]): PlatformVersion[] {
  return now.map((v) => {
    const w = next.find((x) => x.platform === v.platform);
    if (!w) return v;
    const { hook, body, cta, hashtags } = w;
    return { ...v, hook, body, cta, hashtags };
  });
}

/** Brings an earlier version back. What is there now takes its place in the list, so nothing is ever lost. */
export function bringBack(history: readonly EarlierWords[], now: WordsNow, index: number, at: string): { words: WordsNow; history: EarlierWords[] } | null {
  const old = history[index];
  if (!old) return null;
  const rest = history.filter((_, i) => i !== index);
  return {
    words: { copy: old.copy, versions: keepSaved(old.versions, now.versions), ...(old.outline && { outline: old.outline }) },
    history: remember(rest, now, "Before an earlier version was brought back", at),
  };
}

/** Earlier pictures stay beside the new ones; only when there is no room do the oldest go. */
export function keepPictures<T>(earlier: readonly T[], made: readonly T[]): T[] {
  return [...earlier, ...made].slice(-CHANGE_LIMITS.pictures);
}
