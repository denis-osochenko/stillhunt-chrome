import { fold } from "@/tracker/keys";
import type { LabelDef, TrackerRow } from "@/tracker/types";

/**
 * The labels most jobs hold as their current status, for the card menu's "Move to" list
 * (board HLD §6). The current label is the last entry of `status`; rows with an empty
 * status are skipped. Labels no job holds and the `exclude` label (the card's own, matched
 * with `fold`) are dropped; ties follow `labels` order; at most `n` entries, each with the
 * spelling from `labels`.
 */
export function mostUsed(
  rows: TrackerRow[],
  labels: LabelDef[],
  exclude: string,
  n = 5,
): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const current = row.status[row.status.length - 1];
    if (current === undefined || current.trim() === "") continue;
    const key = fold(current);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const excluded = fold(exclude);
  const entries: { label: string; count: number; index: number }[] = [];
  labels.forEach((def, index) => {
    const key = fold(def.label);
    if (key === excluded) return;
    const count = counts.get(key) ?? 0;
    if (count === 0) return;
    entries.push({ label: def.label, count, index });
  });
  entries.sort((a, b) => b.count - a.count || a.index - b.index);
  return entries.slice(0, n).map(({ label, count }) => ({ label, count }));
}
