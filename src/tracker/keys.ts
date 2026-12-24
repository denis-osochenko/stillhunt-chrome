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

/** The key of one of several rows with the same company and title: `mark` tells them apart (Excel HLD §4.7). */
export const twinKey = (key: string, mark: string): string =>
  `${key}\u0000${mark}`;

/** The company and title part of a row's key. */
export const jobKey = (key: string): string =>
  key.split("\u0000", 2).join("\u0000");

/** FNV-1a 32-bit over the UTF-16 code units; lowercase hex, 8 chars. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
