import { fold } from "../../tracker/keys";
import { currentLabel } from "../../tracker/status";
import type { TrackerRow } from "../../tracker/types";

/** Rows per current (latest) label, keyed by the normalised label; rows with an empty status are skipped. */
export function countCurrent(rows: readonly TrackerRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const label = currentLabel(r.status);
    if (label === undefined || label.trim() === "") continue;
    const k = fold(label);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

export const countOf = (counts: Map<string, number>, label: string): number =>
  counts.get(fold(label)) ?? 0;
