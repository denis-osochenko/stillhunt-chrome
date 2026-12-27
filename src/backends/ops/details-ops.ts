/** Changes of the My details tab (my-details HLD §4). Pure: the backends persist the returned edit. */
import {
  alreadyListed,
  cleanDetailText,
  detailColumns,
  detailNameProblem,
  detailRows,
  detailValueProblem,
  noLongerListed,
  seedDetailsTable,
  type DetailChange,
  type RemovedDetail,
  type SavedCell,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { isBlankTable } from "@/tracker/tabs";
import { TrackerError } from "@/errors";

/** The one write a change needs; rows and columns are 0-based, the header is row 0. */
export type DetailsEdit =
  /** The tab is missing or blank: write the whole new table. */
  | { kind: "create"; table: Cell[][] }
  /** Write these cells; the row may be the one after the last. */
  | {
      kind: "cells";
      rowIndex: number;
      cells: Array<{ columnIndex: number; value: string }>;
    }
  | { kind: "delete"; rowIndex: number }
  | { kind: "insert"; rowIndex: number; cells: SavedCell[] };

export interface DetailsResult {
  table: Cell[][];
  /** null: the sheet already says so, nothing to write. */
  edit: DetailsEdit | null;
  /** What a removal took out, for Undo. */
  removed?: RemovedDetail;
  /** The change to use when this one was sent and no answer came (removals and restores). */
  retry?: DetailChange;
}

const invalid = (message: string | null): void => {
  if (message !== null) throw new TrackerError("SchemaInvalid", message);
};

/** Applies one change to the tab as it is now. Throws and changes nothing when it does not fit. */
export function changeDetails(
  table: Cell[][],
  change: DetailChange,
): DetailsResult {
  const blank = isBlankTable(table);
  const base = blank ? seedDetailsTable() : table;
  if (alreadyWritten(base, change))
    return {
      table,
      edit: null,
      ...(change.kind === "remove" && change.tried
        ? { removed: change.tried.detail }
        : {}),
    };
  const edit = editFor(base, change);
  if (edit === null) return { table, edit };
  const next = applyDetailsEdit(base, edit);
  const removed =
    change.kind === "remove" ? removedDetail(base, change.name) : undefined;
  return {
    table: next,
    edit: blank ? { kind: "create", table: next } : edit,
    ...(removed ? { removed } : {}),
    ...retryOf(base, change, removed),
  };
}

/** Rows with the name, the ignored repeats included. */
function rowsNamed(table: Cell[][], name: string): number {
  const col = detailColumns(table).name;
  return table.filter((row, i) => i > 0 && fold(row[col]) === fold(name))
    .length;
}

/**
 * An earlier try of the change was written, though its answer was lost. The
 * name alone does not tell: a tab edited by hand may repeat it.
 */
function alreadyWritten(table: Cell[][], change: DetailChange): boolean {
  if (change.kind === "remove")
    return (
      change.tried !== undefined &&
      rowsNamed(table, change.name) < change.tried.rows
    );
  return (
    change.kind === "restore" &&
    change.rows !== undefined &&
    rowsNamed(table, change.detail.name) >= change.rows
  );
}

function retryOf(
  table: Cell[][],
  change: DetailChange,
  removed: RemovedDetail | undefined,
): { retry?: DetailChange } {
  if (change.kind === "remove" && removed) {
    const rows = rowsNamed(table, change.name);
    return { retry: { ...change, tried: { detail: removed, rows } } };
  }
  if (change.kind === "restore") {
    const rows = change.rows ?? rowsNamed(table, change.detail.name) + 1;
    return { retry: { ...change, rows } };
  }
  return {};
}

function editFor(table: Cell[][], change: DetailChange): DetailsEdit | null {
  const cols = detailColumns(table);
  const rows = detailRows(table);
  const names = rows.map((r) => r.name);
  const rowOf = (name: string) => {
    const row = rows.find((r) => fold(r.name) === fold(name));
    if (!row) throw new TrackerError("RowNotFound", noLongerListed(name));
    return row;
  };
  const checkName = (name: string, others: string[]): void => {
    const used = others.find((o) => fold(o) === fold(name));
    if (used !== undefined)
      throw new TrackerError("Duplicate", alreadyListed(used));
    invalid(detailNameProblem(name, []));
  };
  switch (change.kind) {
    case "add": {
      const name = cleanDetailText(change.name);
      const value = cleanDetailText(change.value);
      checkName(name, names);
      invalid(detailValueProblem(value));
      return {
        kind: "cells",
        rowIndex: table.length,
        cells: [
          { columnIndex: cols.name, value: name },
          ...(value === "" ? [] : [{ columnIndex: cols.value, value }]),
        ],
      };
    }
    case "rename": {
      const row = rowOf(change.name);
      const name = cleanDetailText(change.to);
      if (name === row.name) return null;
      checkName(
        name,
        names.filter((n) => n !== row.name),
      );
      return {
        kind: "cells",
        rowIndex: row.rowIndex,
        cells: [{ columnIndex: cols.name, value: name }],
      };
    }
    case "setValue": {
      const row = rowOf(change.name);
      const value = cleanDetailText(change.value);
      if (value === row.value) return null;
      invalid(detailValueProblem(value));
      return {
        kind: "cells",
        rowIndex: row.rowIndex,
        cells: [{ columnIndex: cols.value, value }],
      };
    }
    case "remove":
      return { kind: "delete", rowIndex: rowOf(change.name).rowIndex };
    case "restore": {
      const rowIndex = placeOf(table, change.detail);
      // A row above that has the name would make the restored one a repeat; one below was there before.
      const above = rows.find(
        (r) =>
          fold(r.name) === fold(change.detail.name) && r.rowIndex < rowIndex,
      );
      if (above) throw new TrackerError("Duplicate", alreadyListed(above.name));
      return {
        kind: "insert",
        rowIndex,
        cells: change.detail.cells ?? rowCells(table, change.detail),
      };
    }
  }
}

function removedDetail(table: Cell[][], name: string): RemovedDetail {
  const rows = detailRows(table);
  const i = rows.findIndex((r) => fold(r.name) === fold(name));
  const row = rows[i] as (typeof rows)[number];
  const above = rows[i - 1];
  return {
    name: row.name,
    value: row.value,
    after: above?.name ?? null,
    ...(above ? { gap: row.rowIndex - above.rowIndex } : {}),
    rowIndex: row.rowIndex,
    cells: [...(table[row.rowIndex] ?? [])],
  };
}

/** The row a removed detail goes back to: below the detail it followed, wherever that is now. */
function placeOf(table: Cell[][], d: RemovedDetail): number {
  const rows = detailRows(table);
  if (d.after === null)
    return d.rowIndex ?? rows[0]?.rowIndex ?? Math.max(1, table.length);
  const above = rows.find((r) => fold(r.name) === fold(d.after));
  if (above) return above.rowIndex + (d.gap ?? 1);
  return Math.max(1, Math.min(d.rowIndex ?? table.length, table.length));
}

function rowCells(table: Cell[][], d: RemovedDetail): Cell[] {
  const cols = detailColumns(table);
  const row: Cell[] = Array.from(
    { length: Math.max(cols.name, cols.value) + 1 },
    () => "",
  );
  row[cols.name] = d.name;
  row[cols.value] = d.value;
  return row;
}

const plain = (c: SavedCell): Cell =>
  typeof c === "object" && c !== null ? c.formula : c;

function applyDetailsEdit(table: Cell[][], edit: DetailsEdit): Cell[][] {
  const next = structuredClone(table);
  if (edit.kind === "create") return edit.table;
  if (edit.kind === "delete") {
    next.splice(edit.rowIndex, 1);
    return next;
  }
  if (edit.kind === "insert") {
    while (next.length < edit.rowIndex) next.push([]);
    next.splice(edit.rowIndex, 0, edit.cells.map(plain));
    return next;
  }
  while (next.length <= edit.rowIndex) next.push([]);
  const row = next[edit.rowIndex] as Cell[];
  for (const { columnIndex, value } of edit.cells) {
    while (row.length < columnIndex) row.push("");
    row[columnIndex] = value;
  }
  return next;
}
