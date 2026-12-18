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
  group: string;
  labels: string[];
}

/**
 * The popover's options: No status (value "") first when some row has none, then the
 * Statuses labels per category in board column order, then the labels the sheet uses
 * but the Statuses list lacks under "Other". Empty groups are left out.
 */
export function statusOptions(
  schema: TrackerSchema,
  unknown: readonly string[],
  hasNoStatus: boolean,
): StatusGroup[] {
  const groups: StatusGroup[] = [];
  if (hasNoStatus) groups.push({ group: "No status", labels: [""] });
  for (const def of boardOrder(schema)) {
    const labels = schema.labels
      .filter((l) => fold(l.category) === fold(def.name))
      .map((l) => l.label);
    if (labels.length > 0) groups.push({ group: def.name, labels });
  }
  if (unknown.length > 0) groups.push({ group: "Other", labels: [...unknown] });
  return groups;
}

/** The filter button's text. */
export function statusFilterLabel(selected: readonly string[]): string {
  if (selected.length === 0) return "Any status";
  if (selected.length === 1) return selected[0] || "No status";
  return `${selected.length} statuses`;
}
