import { fold } from "../../../tracker/keys";
import type { TrackerSchema } from "../../../tracker/types";
import { boardOrder } from "./columns";

/** board HLD §7: the status filter. `current` is the row's last label, "" = none; no selection passes every row. */
export function passesStatus(
  selected: readonly string[],
  current: string,
): boolean {
  if (selected.length === 0) return true;
  const c = fold(current);
  return selected.some((s) => fold(s) === c);
}

export interface StatusGroup {
  /** none = the built-in No status group, other = the built-in Other group; a category may share their names. */
  kind: "none" | "category" | "other";
  group: string;
  labels: string[];
  /** The category's colour (null = none); null for the other kinds. */
  color: string | null;
}

/**
 * The popover's options: No status first when some row has none (or it is selected), then the
 * Statuses labels per category in board column order, then under "Other" the Statuses labels outside
 * the board columns, the labels the sheet uses but Statuses lacks and any selected label found nowhere else, so every selection can be
 * unticked. Empty groups are left out.
 */
export function statusOptions(
  schema: TrackerSchema,
  unknown: readonly string[],
  hasNoStatus: boolean,
  selected: readonly string[] = [],
): StatusGroup[] {
  const groups: StatusGroup[] = [];
  if (hasNoStatus || selected.includes(""))
    groups.push({
      kind: "none",
      group: "No status",
      labels: [""],
      color: null,
    });
  const seen = new Set<string>();
  for (const def of boardOrder(schema)) {
    const labels = schema.labels
      .filter((l) => fold(l.category) === fold(def.name))
      .map((l) => l.label);
    labels.forEach((l) => seen.add(fold(l)));
    if (labels.length > 0)
      groups.push({
        kind: "category",
        group: def.name,
        labels,
        color: def.color,
      });
  }
  const other: string[] = [];
  // Schema labels outside the board columns still sit on the board (fallback column).
  for (const l of [
    ...schema.labels.map((d) => d.label),
    ...unknown,
    ...selected,
  ]) {
    if (l === "" || seen.has(fold(l))) continue;
    seen.add(fold(l));
    other.push(l);
  }
  if (other.length > 0)
    groups.push({ kind: "other", group: "Other", labels: other, color: null });
  return groups;
}

/** The filter button's text. */
export function statusFilterLabel(selected: readonly string[]): string {
  if (selected.length === 0) return "Any status";
  if (selected.length === 1) return selected[0] || "No status";
  return `${selected.length} statuses`;
}
