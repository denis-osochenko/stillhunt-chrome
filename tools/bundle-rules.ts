export const BUDGET = 61440; // 60 KiB

/**
 * Strings that only appear when Svelte or the My details code (the tab title,
 * my-details PRD §8) leaked into the content script. Lower case: matched
 * against the bundle lower-cased.
 */
export const FORBIDDEN_MARKERS = [
  "svelte.dev/e/",
  "svelte/internal",
  "my details",
] as const;

/** Problems with the content script bundle; empty when it is fine. */
export function bundleProblems(content: string, size: number): string[] {
  const problems: string[] = [];
  if (size > BUDGET) problems.push(`over budget by ${size - BUDGET} bytes`);
  const lower = content.toLowerCase();
  for (const m of FORBIDDEN_MARKERS)
    if (lower.includes(m)) problems.push(`contains forbidden marker "${m}"`);
  return problems;
}
