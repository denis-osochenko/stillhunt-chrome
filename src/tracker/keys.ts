const INVISIBLE = /[\u200B\u200C\u200D\u2060\uFEFF\u00AD]/g;

/**
 * Canonical form for comparing labels, categories, headers, setting keys and tab titles:
 * NFKC, invisible characters dropped, whitespace runs collapsed to one space, trimmed, lowercased.
 */
export function fold(s: unknown): string {
  if (s === null || s === undefined) return "";
  return String(s)
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Canonical form for comparing sheet and LinkedIn text; identical to `fold`. Punctuation is kept. */
export function normalize(s: unknown): string {
  return fold(s);
}

export function rowKey(company: string, title: string): string {
  return normalize(company) + "\u0000" + normalize(title);
}
