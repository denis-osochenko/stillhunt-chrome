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

/** The company and title part of a row's key: an Excel tracker adds to it to tell twin rows apart. */
export const jobKey = (key: string): string =>
  key.split("\u0000", 2).join("\u0000");

/** A row's key once its company and title are these: a job that stays keeps the row's own key. */
export function renamedKey(
  key: string,
  company: string,
  title: string,
): string {
  const job = rowKey(company, title);
  return jobKey(key) === job ? key : job;
}
