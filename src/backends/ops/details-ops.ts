/**
 * What one change does to the `My details` table (my-details HLD §5.2), used by both backends.
 * Pure: returns a copy and the edit to write, or throws a TrackerError and changes nothing.
 */
import {
  NO_TAB,
  cleanText,
  detailColumns,
  detailsTable,
  gone,
  isBlankDetails,
  nameError,
  NAMELESS,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";

/** The one write a change needs; rows and columns are 0-based, the header row being 0. */
export type DetailEdit =
  | { kind: "none" }
  | { kind: "cell"; row: number; column: number; text: string }
  | { kind: "append"; row: number; cells: { column: number; text: string }[] }
  | { kind: "delete"; row: number; removed: Omit<RemovedDetail, "cells"> }
  | { kind: "insert"; row: number; cells: unknown[] };

export interface DetailResult {
  table: Cell[][];
  /** The tab was missing or blank, so the table starts from the predefined names. */
  created: boolean;
  edit: DetailEdit;
}

const cellText = (c: Cell | undefined): string => String(c ?? "");

interface Counted {
  row: number;
  name: string;
}

/** The rows that count: with a name, the first of each. */
function counted(table: Cell[][], nameColumn: number): Counted[] {
  const seen = new Set<string>();
  const out: Counted[] = [];
  table.forEach((cells, row) => {
    const name = cellText(cells[nameColumn]).trim();
    const key = fold(name);
    if (row === 0 || key === "" || seen.has(key)) return;
    seen.add(key);
    out.push({ row, name });
  });
  return out;
}

/** The index after the last row that holds anything in any column. */
function filledRows(table: Cell[][]): number {
  let end = table.length;
  while (end > 0 && (table[end - 1] ?? []).every((c) => cellText(c) === ""))
    end--;
  return end;
}

function put(table: Cell[][], row: number, column: number, text: string): void {
  while (table.length <= row) table.push([]);
  const cells = table[row] as Cell[];
  while (cells.length < column) cells.push("");
  cells[column] = text;
}

function refuse(error: string): never {
  throw new TrackerError(
    error === NAMELESS ? "SchemaInvalid" : "Duplicate",
    error,
  );
}

export function applyDetailChange(
  table: Cell[][] | undefined,
  change: DetailChange,
): DetailResult {
  const created = table === undefined || isBlankDetails(table);
  if (created && change.kind === "restore")
    throw new TrackerError("SchemaInvalid", NO_TAB);
  const next = created ? detailsTable() : structuredClone(table);
  const columns = detailColumns(next[0] ?? []);
  const rows = counted(next, columns.name);
  const names = (except?: Counted): string[] =>
    rows.filter((r) => r !== except).map((r) => r.name);
  const valueAt = (row: number): string => cellText(next[row]?.[columns.value]);
  const done = (edit: DetailEdit): DetailResult => ({
    table: next,
    created,
    edit,
  });

  if (change.kind === "add") {
    const name = cleanText(change.name);
    const error = nameError(name, names());
    if (error !== null) refuse(error);
    const row = Math.max(filledRows(next), 1);
    const cells = [
      { column: columns.name, text: name },
      { column: columns.value, text: cleanText(change.value) },
    ];
    for (const c of cells) put(next, row, c.column, c.text);
    return done({ kind: "append", row, cells });
  }

  if (change.kind === "restore") {
    const { name, value, cells } = change.row;
    const end = filledRows(next);
    const row = Math.max(Math.min(change.row.row, end), 1);
    // The insert already ran and its answer was lost. Past the end, it is the last filled row.
    const ran = Math.min(change.row.row, end - 1);
    if (
      ran > 0 &&
      cellText(next[ran]?.[columns.name]).trim() === name &&
      valueAt(ran) === value
    )
      return done({ kind: "none" });
    next.splice(row, 0, []);
    put(next, row, columns.name, name);
    put(next, row, columns.value, value);
    return done({ kind: "insert", row, cells });
  }

  const found = rows.find((r) => fold(r.name) === fold(change.name));
  if (found === undefined)
    throw new TrackerError("RowNotFound", gone(change.name));
  const { row } = found;

  if (change.kind === "remove") {
    const removed = {
      name: found.name,
      value: valueAt(row),
      position: rows.indexOf(found),
      row,
    };
    next.splice(row, 1);
    return done({ kind: "delete", row, removed });
  }

  const text = cleanText(change.text);
  if (change.field === "name") {
    const error = nameError(text, names(found));
    if (error !== null) refuse(error);
  }
  const column = columns[change.field];
  if (cellText(next[row]?.[column]) === text) return done({ kind: "none" });
  put(next, row, column, text);
  return done({ kind: "cell", row, column, text });
}
