import { localDateToSerial } from "@/tracker/dates";
import { fold } from "@/tracker/keys";
import { labelColour, toneFromColour, type Tone } from "@/tracker/tone";
import type { LocalDate, TrackerRow, TrackerSchema } from "@/tracker/types";
import type { Card } from "./types";

/** What a card needs from its column: the column's labels and whether it is the last one. */
export interface ColumnFacts {
  labels: string[];
  last: boolean;
}

/** The pill tone of a label in this schema; null is neutral. */
export function labelTone(schema: TrackerSchema, label: string): Tone | null {
  return toneFromColour(labelColour(schema.labels, schema.categories, label));
}

/** What a card takes from its status alone: the same for every job with that status in the column. */
export interface LabelFacts {
  tone: Tone | null;
  showPill: boolean;
}

/** The pill of a label in a column (PRD §6): see `toCard`. */
export function labelFacts(
  schema: TrackerSchema,
  column: ColumnFacts,
  label: string,
): LabelFacts {
  return {
    tone: labelTone(schema, label),
    showPill:
      label !== "" &&
      (column.labels.length > 1 ||
        !column.labels.some((l) => fold(l) === fold(label))),
  };
}

/** The current label of a row, the last entry of its status; "" when it has none. */
export function labelOf(row: TrackerRow): string {
  const last = row.status.at(-1);
  return last === undefined || last.trim() === "" ? "" : last;
}

/**
 * The card of a row (board HLD §6, PRD §6). The label is the last status
 * entry; the pill shows when the column holds more than one label or the
 * label is not the column's only label (fallback rows, the No status column).
 * The age counts whole local days from `updatedOn ?? addedOn` to `today`; the
 * stale mark replaces it outside the last column at `staleDays` or more.
 * `facts`: what `labelFacts` answered for this label and column already.
 */
export function toCard(
  row: TrackerRow,
  schema: TrackerSchema,
  column: ColumnFacts,
  staleDays: number,
  today: LocalDate,
  facts: LabelFacts = labelFacts(schema, column, labelOf(row)),
): Card {
  const date = row.updatedOn ?? row.addedOn;
  const ageDays =
    date === undefined
      ? null
      : localDateToSerial(today) - localDateToSerial(date);
  return {
    id: row.ref.key,
    key: row.ref.key,
    duplicate: false,
    ref: row.ref,
    company: row.company,
    title: row.title,
    label: labelOf(row),
    tone: facts.tone,
    showPill: facts.showPill,
    ageDays,
    stale: !column.last && ageDays !== null && ageDays >= staleDays,
    link: (row.link ?? "").trim(),
    hasNotes: (row.notes ?? "").trim() !== "",
    pending: null,
    naming: false,
  };
}
