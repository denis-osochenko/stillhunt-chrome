import { localDateToSerial } from "../../../tracker/dates";
import { fold } from "../../../tracker/keys";
import { labelColour, toneFromColour } from "../../../tracker/tone";
import type {
  LocalDate,
  TrackerRow,
  TrackerSchema,
} from "../../../tracker/types";
import type { Card } from "./types";

/** What a card needs from its column: the column's labels and whether it is the last one. */
export interface ColumnFacts {
  labels: string[];
  last: boolean;
}

/**
 * The card of a row (board HLD §6, PRD §6). The label is the last status
 * entry; the pill shows when the column holds more than one label or the
 * label is not the column's only label (fallback rows, the No status column).
 * The age counts whole local days from `updatedOn ?? addedOn` to `today`; the
 * stale mark replaces it outside the last column at `staleDays` or more.
 */
export function toCard(
  row: TrackerRow,
  schema: TrackerSchema,
  column: ColumnFacts,
  staleDays: number,
  today: LocalDate,
): Card {
  const last = row.status[row.status.length - 1];
  const label = last === undefined || last.trim() === "" ? "" : last;
  const date = row.updatedOn ?? row.addedOn;
  const ageDays =
    date === undefined
      ? null
      : localDateToSerial(today) - localDateToSerial(date);
  const showPill =
    label !== "" &&
    (column.labels.length > 1 ||
      !column.labels.some((l) => fold(l) === fold(label)));
  return {
    key: row.ref.key,
    ref: row.ref,
    company: row.company,
    title: row.title,
    label,
    tone: toneFromColour(labelColour(schema.labels, schema.categories, label)),
    showPill,
    ageDays,
    stale: !column.last && ageDays !== null && ageDays >= staleDays,
    hasNotes: (row.notes ?? "").trim() !== "",
    pending: null,
  };
}
