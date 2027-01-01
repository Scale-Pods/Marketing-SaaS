/**
 * Words a person (or the model) wants searched, made safe to put in a search: letters, numbers, spaces, hyphen,
 * apostrophe and dot only (no quotes, colons or brackets, so a term cannot add a search operator), one line,
 * 2 to 60 characters.
 */
export const MAX_SEARCH_TERMS = 6;
/** How many of their own a customer can add to one scan. */
export const MAX_CUSTOM_KEYWORDS = 5;

export function cleanSearchTerm(raw: string): string | null {
  const term = raw
    .replace(/[^\p{L}\p{M}\p{N}\s\-'.]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return term.length >= 2 && /[\p{L}\p{N}]/u.test(term) ? term : null;
}

/** Cleaned, without repeats (ignoring case), in the order given, at most `max`. */
export function cleanSearchTerms(raw: readonly string[], max = MAX_SEARCH_TERMS): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const term = cleanSearchTerm(item);
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
    if (out.length === max) break;
  }
  return out;
}
