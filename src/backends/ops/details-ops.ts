/**
 * my-details PRD §4 and §9: the detail writes as pure table ops over a
 * TrackerDocument, like settings-ops. Each returns a new document plus the
 * change the Sheets backend must write; a failure throws and changes nothing.
 *
 * A missing or blank tab is first filled with the predefined names as they are
 * shown, so every op works on one table. Such a write is a whole-table change;
 * on an initialised tab the change touches only the rows and cells it names.
 */
import { TrackerError } from "@/errors";
import {
  cleanDetailName,
  cleanDetailValue,
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  detailRows,
  detailsTable,
  isBlankDetailsTable,
  isValidDetailValue,
  predefinedDetails,
  validateDetailName,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import type { TrackerDocument } from "./table-ops";

/**
 * What the Sheets backend writes. Row indexes are 0-based with the header at 0,
 * the same as the sheet rows.
 * - `table`: the whole tab (a missing or blank tab; the side-tab writer adds it).
 * - `cell`: one Name (col 0) or Value (col 1) cell of an existing row.
 * - `append`: Name and Value of a row after the last used row.
 * - `insert`: a new row at `rowIndex`, pushing the rows below it down.
 * - `delete`: the row at `rowIndex` is removed with its extra columns.
 */
export type DetailChange =
  | { kind: "table"; table: Cell[][] }
  | { kind: "cell"; rowIndex: number; col: 0 | 1; value: string }
  | { kind: "append"; rowIndex: number; name: string; value: string }
  | { kind: "insert"; rowIndex: number; name: string; value: string }
  | { kind: "delete"; rowIndex: number };

/** `change` is null when the op leaves the stored tab as it is (same text). */
export interface DetailResult {
  doc: TrackerDocument;
  change: DetailChange | null;
}

interface Working {
  table: Cell[][];
  /** The stored tab was missing or blank: the write is the whole table. */
  blank: boolean;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

function working(doc: TrackerDocument): Working {
  const stored = doc.tables.details ?? [];
  if (isBlankDetailsTable(stored))
    return { table: detailsTable(predefinedDetails()), blank: true };
  return { table: structuredClone(stored), blank: false };
}

/** Row texts with trailing blanks dropped, so only a real change compares unequal. */
function texts(table: Cell[][]): string {
  return JSON.stringify(
    table.map((r) => {
      const out = r.map(text);
      while (out.length > 0 && out[out.length - 1] === "") out.pop();
      return out;
    }),
  );
}

/** The index of the row holding `name` (first counted row, matched through fold). */
function rowOf(table: Cell[][], name: string): number {
  const key = fold(name);
  const hit = detailRows(table).find((d) => fold(d.name) === key);
  if (hit === undefined)
    throw new TrackerError("RowNotFound", "No detail has this name.");
  return hit.row;
}

/** The names of the counted rows other than `row` (pass -1 for all of them). */
function namesExcept(table: Cell[][], row: number): string[] {
  return detailRows(table)
    .filter((d) => d.row !== row)
    .map((d) => d.name);
}

/** my-details PRD §3, §6: empty or too long is SchemaInvalid; a name already used is Duplicate. */
function checkName(name: string, others: readonly string[]): string {
  const problem = validateDetailName(name, others);
  if (problem === "taken")
    throw new TrackerError(
      "Duplicate",
      "A detail with this name is already in the list.",
    );
  if (problem === "empty")
    throw new TrackerError("SchemaInvalid", "A detail needs a name.");
  if (problem === "tooLong")
    throw new TrackerError(
      "SchemaInvalid",
      `A detail name can be up to ${DETAIL_NAME_MAX} characters.`,
    );
  return cleanDetailName(name);
}

/** The cleaned value, or SchemaInvalid when it is too long. */
function checkValue(value: string): string {
  if (!isValidDetailValue(value))
    throw new TrackerError(
      "SchemaInvalid",
      `A detail value can be up to ${DETAIL_VALUE_MAX} characters.`,
    );
  return cleanDetailValue(value);
}

/** The last row that holds any text (the header counts), so an append goes after it. */
function lastUsedRow(table: Cell[][]): number {
  let i = table.length - 1;
  while (i > 0 && (table[i] ?? []).every((c) => text(c) === "")) i--;
  return i;
}

function setCell(
  table: Cell[][],
  row: number,
  col: 0 | 1,
  value: string,
): void {
  const cells = table[row] ?? (table[row] = []);
  while (cells.length < col) cells.push("");
  cells[col] = value;
}

/** The new document with `edit` applied to the working table, or no change when the text is the same. */
function commit(
  doc: TrackerDocument,
  w: Working,
  edit: (table: Cell[][]) => void,
  change: DetailChange,
): DetailResult {
  const next = structuredClone(w.table);
  edit(next);
  if (texts(next) === texts(w.table))
    return { doc: structuredClone(doc), change: null };
  return {
    doc: { ...doc, tables: { ...doc.tables, details: next } },
    change: w.blank ? { kind: "table", table: next } : change,
  };
}

/** my-details PRD §6: renames one detail; only its Name cell is written. */
export function renameDetail(
  doc: TrackerDocument,
  name: string,
  newName: string,
): DetailResult {
  const w = working(doc);
  const row = rowOf(w.table, name);
  const clean = checkName(newName, namesExcept(w.table, row));
  return commit(doc, w, (t) => setCell(t, row, 0, clean), {
    kind: "cell",
    rowIndex: row,
    col: 0,
    value: clean,
  });
}

/** my-details PRD §6: sets one detail's value; only its Value cell is written. */
export function setDetailValue(
  doc: TrackerDocument,
  name: string,
  value: string,
): DetailResult {
  const w = working(doc);
  const row = rowOf(w.table, name);
  const clean = checkValue(value);
  return commit(doc, w, (t) => setCell(t, row, 1, clean), {
    kind: "cell",
    rowIndex: row,
    col: 1,
    value: clean,
  });
}

/** my-details PRD §6, §9: a new detail goes in a row after the last used row. */
export function addDetail(
  doc: TrackerDocument,
  name: string,
  value: string,
): DetailResult {
  const w = working(doc);
  const clean = checkName(name, namesExcept(w.table, -1));
  const v = checkValue(value);
  const at = lastUsedRow(w.table) + 1;
  return commit(doc, w, (t) => void (t[at] = [clean, v]), {
    kind: "append",
    rowIndex: at,
    name: clean,
    value: v,
  });
}

/** my-details PRD §6, §9: removes the detail's row, extra columns included. */
export function removeDetail(doc: TrackerDocument, name: string): DetailResult {
  const w = working(doc);
  const row = rowOf(w.table, name);
  return commit(doc, w, (t) => void t.splice(row, 1), {
    kind: "delete",
    rowIndex: row,
  });
}

/**
 * my-details PRD §6: puts a removed detail back right after the detail named
 * `after` (null: directly below the header). When no row has that name, the
 * detail goes after the last used row.
 *
 * An undo, not a typed change: the name and value are what the row held when it
 * was removed, so they are not checked for length or for a repeat. A repeat is
 * the removed row's own position again: the restored row sits above the repeated
 * one, so it counts again, as it did before the removal.
 */
export function restoreDetail(
  doc: TrackerDocument,
  name: string,
  value: string,
  after: string | null,
): DetailResult {
  const w = working(doc);
  const clean = cleanDetailName(name);
  if (clean === "")
    throw new TrackerError("SchemaInvalid", "A detail needs a name.");
  const v = cleanDetailValue(value);
  let at: number;
  if (after === null) at = 1;
  else {
    const key = fold(after);
    const hit = detailRows(w.table).find((d) => fold(d.name) === key);
    at = hit === undefined ? lastUsedRow(w.table) + 1 : hit.row + 1;
  }
  return commit(doc, w, (t) => void t.splice(at, 0, [clean, v]), {
    kind: "insert",
    rowIndex: at,
    name: clean,
    value: v,
  });
}
