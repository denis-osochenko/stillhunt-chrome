/** My details tab operations (my-details HLD §4), shared by every backend. Pure; no imports from table-ops. */
import {
  DETAIL_NAME_COLUMN,
  DETAIL_NAME_MAX,
  DETAIL_NAME_REQUIRED,
  DETAIL_VALUE_COLUMN,
  DETAIL_VALUE_MAX,
  cleanDetailText,
  detailGone,
  detailTaken,
  isBlankDetails,
  parseDetailRows,
  sameDetailName,
  seedDetailsTable,
  type DetailChange,
  type DetailRow,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";

/** One write to the tab, 0-based with the header at row 0; a backend applies the steps in order. */
export type DetailStep =
  | { type: "write"; row: number; column: number; cells: Cell[] }
  | { type: "insertRow"; row: number }
  | { type: "deleteRow"; row: number };

export interface DetailsEdit {
  /** The tab after the change. */
  table: Cell[][];
  /** The tab was missing or blank: `table` is the predefined names with the change, to be written whole. */
  seeded: boolean;
  /** The writes that turn the stored tab into `table`; empty when nothing changes or when `seeded`. */
  steps: DetailStep[];
  /** The row a `remove` took out. */
  removed?: RemovedDetail;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** Rows up to the last one that holds anything; the header row always counts. */
function usedRows(table: Cell[][]): number {
  let n = table.length;
  while (n > 1 && (table[n - 1] ?? []).every((c) => text(c) === "")) n--;
  return Math.max(1, n);
}

function nameOf(raw: string): string {
  const name = cleanDetailText(raw);
  if (name === "")
    throw new TrackerError("SchemaInvalid", DETAIL_NAME_REQUIRED);
  if (name.length > DETAIL_NAME_MAX)
    throw new TrackerError(
      "SchemaInvalid",
      `A name can be up to ${DETAIL_NAME_MAX} characters.`,
    );
  return name;
}

function valueOf(raw: string): string {
  const value = cleanDetailText(raw);
  if (value.length > DETAIL_VALUE_MAX)
    throw new TrackerError(
      "SchemaInvalid",
      `A value can be up to ${DETAIL_VALUE_MAX} characters.`,
    );
  return value;
}

/** The row that has the name now; RowNotFound when the sheet no longer has it. */
function rowOf(rows: DetailRow[], name: string): DetailRow {
  const found = rows.find((r) => sameDetailName(r.name, name));
  if (found === undefined)
    throw new TrackerError("RowNotFound", detailGone(cleanDetailText(name)));
  return found;
}

/**
 * Duplicate when a row that counts, other than `except`, already has the name. A repeat the reading rules ignore
 * takes no name: the first row may change its casing beside it, or come back above it.
 */
function refuseTaken(rows: DetailRow[], name: string, except?: number): void {
  const taken = rows.some(
    (r) => r.row !== except && sameDetailName(r.name, name),
  );
  if (taken) throw new TrackerError("Duplicate", detailTaken(name));
}

function setCell(table: Cell[][], row: number, column: number, v: Cell): void {
  while (table.length <= row) table.push([]);
  const cells = table[row] as Cell[];
  while (cells.length <= column) cells.push("");
  cells[column] = v;
}

/**
 * Applies one change to the stored tab (`undefined`: no tab) and returns the tab after it with the writes that get there.
 * A change addresses its row by the name the row has now, so a hand edit in between is followed, not overwritten.
 * Throws a TrackerError and changes nothing: SchemaInvalid (a bad name or value), Duplicate (the name is taken),
 * RowNotFound (no row has the name).
 */
export function changeDetails(
  stored: Cell[][] | undefined,
  change: DetailChange,
): DetailsEdit {
  const seeded = isBlankDetails(stored);
  const table: Cell[][] = seeded
    ? seedDetailsTable()
    : (stored ?? []).map((r) => [...r]);
  const rows = parseDetailRows(table);
  const steps: DetailStep[] = [];
  let removed: RemovedDetail | undefined;
  const write = (row: number, column: number, cells: Cell[]): void => {
    cells.forEach((c, i) => setCell(table, row, column + i, c));
    steps.push({ type: "write", row, column, cells });
  };

  switch (change.kind) {
    case "rename": {
      const to = nameOf(change.to);
      const target = rowOf(rows, change.name);
      refuseTaken(rows, to, target.row);
      if (target.name !== to) write(target.row, DETAIL_NAME_COLUMN, [to]);
      break;
    }
    case "value": {
      const value = valueOf(change.value);
      const target = rowOf(rows, change.name);
      if (target.value !== value)
        write(target.row, DETAIL_VALUE_COLUMN, [value]);
      break;
    }
    case "add": {
      const name = nameOf(change.name);
      const value = valueOf(change.value);
      refuseTaken(rows, name);
      write(usedRows(table), DETAIL_NAME_COLUMN, [name, value]);
      break;
    }
    case "remove": {
      const target = rowOf(rows, change.name);
      removed = { row: target.row, cells: [...(table[target.row] ?? [])] };
      table.splice(target.row, 1);
      steps.push({ type: "deleteRow", row: target.row });
      break;
    }
    case "restore": {
      const name = text(change.cells[DETAIL_NAME_COLUMN]);
      if (name === "")
        throw new TrackerError("SchemaInvalid", DETAIL_NAME_REQUIRED);
      // Its old place, or the end of the list when the tab is shorter now.
      const row = Math.min(Math.max(1, change.row), usedRows(table));
      // Only a row above that place would hide the restored one. A same-named row below it is the repeat
      // that was ignored before the removal, and is ignored again.
      refuseTaken(
        rows.filter((r) => r.row < row),
        name,
      );
      table.splice(row, 0, []);
      steps.push({ type: "insertRow", row });
      write(row, DETAIL_NAME_COLUMN, [...change.cells]);
      break;
    }
  }
  return {
    table,
    seeded,
    steps: seeded ? [] : steps,
    ...(removed ? { removed } : {}),
  };
}
