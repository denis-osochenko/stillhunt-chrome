/**
 * Header-keyed row writes as pure document ops (board HLD §8.2, §8.3). Neither op sorts;
 * callers do.
 */
import { TrackerError } from "@/errors";
import { columnNames } from "@/tracker/column-names";
import { toLocalDate } from "@/tracker/dates";
import { jobKey, rowKey } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { dropLastLabel, sameChain } from "@/tracker/status";
import type { LabelDef, LocalDate, RowRef, UndoRecord } from "@/tracker/types";
import { withoutAdded } from "./status-ops";
import {
  applyEdits,
  DATE_COLUMNS,
  parseDocument,
  resolveRef,
  type CellEdit,
  type TrackerDocument,
} from "./table-ops";
import type { CellChanges, CellValues } from "../types";

const text = (c: Cell | undefined): string => String(c ?? "").trim();
const isDateName = (name: string): boolean =>
  (DATE_COLUMNS as readonly string[]).includes(name);
const READ_ONLY = ["Status", "Added on"];
/** The one date column a person may set by hand (the panel's date picker); always a calendar date. */
export const UPDATED_ON = "Updated on";

/** Whether a change set writes Updated on, the only edit that moves a row in the sort order. */
export const resortsRows = (changes: Record<string, string>): boolean =>
  UPDATED_ON in changes;

export function updateCells(
  doc: TrackerDocument,
  ref: RowRef,
  changes: CellChanges,
  expected: CellValues,
): { doc: TrackerDocument; edits: CellEdit[]; ref: RowRef } {
  const names = columnNames(doc.tables.main[0] ?? []);
  for (const k of Object.keys(changes)) {
    if (READ_ONLY.includes(k))
      throw new TrackerError(
        "SchemaInvalid",
        k === "Status"
          ? "Use setStatus to change Status."
          : `${k} cannot be edited.`,
      );
    if (!names.has(k))
      throw new TrackerError("SchemaInvalid", `Unknown column "${k}".`);
    if (k === UPDATED_ON && toLocalDate(changes[k] ?? null) === undefined)
      throw new TrackerError("SchemaInvalid", `${k} must be a date.`);
  }
  for (const k of Object.keys(expected))
    if (!names.has(k))
      throw new TrackerError("SchemaInvalid", `Unknown column "${k}".`);

  const { rows } = parseDocument(doc);
  const row = resolveRef(rows, ref);
  const rowIndex = row.ref.rowNumber - 1;
  const cells = doc.tables.main[rowIndex] ?? [];

  // board HLD §8.3: a formula or typed cell is refused before the Conflict check, so no one is offered "Use my text" for a write that cannot succeed.
  for (const k of Object.keys(changes))
    if (doc.formulas?.has(`${rowIndex}:${names.get(k)}`))
      throw new TrackerError(
        "FormulaCell",
        "This cell holds a formula in the sheet.",
      );
  for (const k of Object.keys(changes))
    if (doc.typed?.has(`${rowIndex}:${names.get(k)}`))
      throw new TrackerError(
        "TypedCell",
        "This cell holds a number or a date in the sheet. Edit it there.",
      );

  // Null prototype: a `__proto__` header stays an ordinary key.
  const current: CellValues = Object.create(null) as CellValues;
  let conflict = false;
  for (const [k, want] of Object.entries(expected)) {
    const col = names.get(k) as number;
    const cell = cells[col];
    const shown = doc.typed?.get(`${rowIndex}:${col}`);
    const have =
      shown !== undefined
        ? shown.trim()
        : isDateName(k)
          ? (toLocalDate(cell ?? null) ?? text(cell))
          : text(cell);
    current[k] = have;
    if (have !== want.trim()) conflict = true;
  }
  if (conflict)
    throw new TrackerError(
      "Conflict",
      "The row changed since it was read.",
      current,
    );

  const after = (name: "Company" | "Title"): string =>
    name in changes
      ? text(changes[name])
      : text(cells[names.get(name) as number]);
  const company = after("Company");
  if ("Company" in changes && company === "")
    throw new TrackerError("SchemaInvalid", "Company cannot be empty.");
  const key = rowKey(company, after("Title"));
  // A twin row may keep its job: only taking another row's job makes a duplicate.
  if (
    key !== jobKey(row.ref.key) &&
    rows.some((r) => jobKey(r.ref.key) === key)
  )
    throw new TrackerError("Duplicate", "This job is already in the tracker.");

  const edits: CellEdit[] = Object.entries(changes).map(([k, value]) => ({
    rowIndex,
    columnIndex: names.get(k) as number,
    value,
    isDate: k === UPDATED_ON,
  }));
  return {
    doc: applyEdits(doc, edits),
    edits,
    ref: { key, rowNumber: row.ref.rowNumber },
  };
}

export function undoStatus(
  doc: TrackerDocument,
  ref: RowRef,
  undo: UndoRecord,
  updatedOn: LocalDate | "",
  expected: string[],
  added?: LabelDef,
): {
  doc: TrackerDocument;
  edits: CellEdit[];
  ref: RowRef;
  /** The row of `added` was taken out of Statuses; `edits` lists the job's cells only. */
  emptied: boolean;
} {
  const { schema, rows } = parseDocument(doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined)
    throw new TrackerError(
      "SchemaInvalid",
      'The tracker has no "Status" column.',
    );
  const row = resolveRef(rows, ref);
  const rowIndex = row.ref.rowNumber - 1;
  const rawCell = String(doc.tables.main[rowIndex]?.[statusCol] ?? "");
  if (!sameChain(expected, row.status))
    throw new TrackerError(
      "Conflict",
      "The status changed since it was read.",
      { Status: text(rawCell) },
    );
  const edits: CellEdit[] = [
    {
      rowIndex,
      columnIndex: statusCol,
      value:
        undo.kind === "restore" ? undo.previousCell : dropLastLabel(rawCell),
      isDate: false,
    },
  ];
  const updatedCol = schema.columns[UPDATED_ON];
  if (updatedCol !== undefined)
    edits.push({
      rowIndex,
      columnIndex: updatedCol,
      value: updatedOn,
      isDate: true,
    });
  const back = applyEdits(doc, edits);
  // any-status HLD §3.3: whether the status is still needed shows once the job is back.
  const next = added ? withoutAdded(back, added) : back;
  return { doc: next, edits, ref: row.ref, emptied: next !== back };
}
