import { findUnapprovedStatistics } from "@growth-os/ai";
import type { BrandContext } from "@growth-os/shared";

/** Remove every sentence that contains one of the given statistics. Line breaks stay, so headings and lists survive. */
export function stripSentencesWith(text: string, tokens: string[]): string {
  return text
    .split("\n")
    .flatMap((line) => {
      if (!tokens.some((t) => line.includes(t))) return [line];
      const kept = line
        .split(/(?<=[.!?])\s+/)
        .filter((s) => s.trim() && !tokens.some((t) => s.includes(t)))
        .join(" ");
      // A list marker or heading left with nothing after it is dropped with its sentence.
      return /^\s*(?:[-*+]|\d+\.|#{1,6})?\s*$/.test(kept) ? [] : [kept];
    })
    .join("\n")
    .trim();
}

/** Take invented figures out of one short line: a headline cannot lose a whole sentence, so only the figure goes. */
export function stripTokens(text: string, bad: string[]): string {
  let t = text;
  for (const b of bad) t = t.split(b).join("");
  return t.replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?])/g, "$1").trim();
}

/** Final safety net: if invented statistics survive the retry, cut the sentences that carry them. */
export function removeUnapprovedStatistics(text: string, ctx: BrandContext): string {
  const bad = findUnapprovedStatistics(text, ctx);
  return bad.length ? stripSentencesWith(text, bad) : text;
}
