import type { TrackerRow } from "../../tracker/types";

/** Rows whose status chain has more than one label (they lose history in single mode). */
export function countChains(rows: TrackerRow[]): number {
  return rows.filter((r) => r.status.length > 1).length;
}
