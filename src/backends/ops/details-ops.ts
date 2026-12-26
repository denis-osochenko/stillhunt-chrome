/** Changes to the My details tab (my-details HLD §4). Pure, shared by every backend. */
import {
  detailColumns,
  detailNameError,
  detailRows,
  detailsTable,
  detailValueError,
  findDetail,
  nameGone,
  nameTaken,
  oneLine,
  PREDEFINED_DETAILS,
  sameDetail,
  type DetailChange,
  type DetailRow,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import { isBlankTable } from "./settings-ops";

/** What a backend writes for one change; row and column numbers are 0-based, the header is row 0. */
export type DetailsStep =
  | { kind: "none" }
  /** The tab was missing or blank: write the whole table. */
  | { kind: "create" }
  | { kind: "cells"; row: number; cells: { column: number; value: string }[] }
  | { kind: "insertRow"; row: number; cells: Cell[] }
  | { kind: "deleteRow"; row: number };

export interface DetailsEdit {
  /** The table after the change. */
  table: Cell[][];
  step: DetailsStep;
  /** Set by a removal: what Undo needs. */
  removed?: RemovedDetail;
}

const refuse = (message: string | null): void => {
  if (message !== null) throw new TrackerError("SchemaInvalid", message);
};

/** `row` widened to hold `column`, with `value` in it. */
function withCell(row: readonly Cell[], column: number, value: Cell): Cell[] {
  const out = [...row];
  while (out.length <= column) out.push("");
  out[column] = value;
  return out;
}

/** Where a removed row goes back: as far below the named row above it as it was. */
function restoreIndex(
  removed: RemovedDetail,
  rows: readonly DetailRow[],
  length: number,
): number {
  const above = removed.previous;
  const now = above === null ? undefined : findDetail(rows, above.name);
  const index =
    above === null || now === undefined
      ? removed.index
      : removed.index + now.index - above.index;
  return Math.min(Math.max(index, 1), length);
}

/**
 * Applies one change to a fresh read of the tab. A blank table counts as the
 * predefined names. Refusals throw and change nothing: `RowNotFound` when no
 * row has the name, `Duplicate` for a used name, `SchemaInvalid` for a bad one.
 */
export function editDetails(
  input: readonly Cell[][],
  change: DetailChange,
): DetailsEdit {
  const blank = isBlankTable(input as Cell[][]);
  const table: Cell[][] = blank
    ? detailsTable(PREDEFINED_DETAILS)
    : input.map((r) => [...r]);
  const cols = detailColumns(table[0]);
  const rows = detailRows(table);
  const none: DetailsEdit = { table: [...input], step: { kind: "none" } };
  const done = (step: DetailsStep): DetailsEdit => ({
    table,
    step: blank ? { kind: "create" } : step,
  });
  const target = (name: string): DetailRow => {
    const row = findDetail(rows, name);
    if (row === undefined)
      throw new TrackerError("RowNotFound", nameGone(name));
    return row;
  };
  const checkFree = (name: string, others: readonly DetailRow[]): void => {
    const taken = findDetail(others, name);
    if (taken) throw new TrackerError("Duplicate", nameTaken(taken.name));
    refuse(detailNameError(name, []));
  };
  const setCell = (row: number, column: number, value: string): DetailsEdit => {
    table[row] = withCell(table[row] ?? [], column, value);
    return done({ kind: "cells", row, cells: [{ column, value }] });
  };

  switch (change.kind) {
    case "add": {
      const name = oneLine(change.name);
      const value = oneLine(change.value);
      checkFree(name, rows);
      refuse(detailValueError(value));
      const row = table.length;
      table.push(withCell(withCell([], cols.name, name), cols.value, value));
      return done({
        kind: "cells",
        row,
        cells: [
          { column: cols.name, value: name },
          { column: cols.value, value },
        ],
      });
    }
    case "rename": {
      const row = target(change.name);
      const to = oneLine(change.to);
      // Its own repeats are ignored rows, not other details.
      checkFree(
        to,
        rows.filter((r) => !sameDetail(r.name, row.name)),
      );
      return to === row.name ? none : setCell(row.index, cols.name, to);
    }
    case "setValue": {
      const row = target(change.name);
      const value = oneLine(change.value);
      refuse(detailValueError(value));
      return value === row.value ? none : setCell(row.index, cols.value, value);
    }
    case "remove": {
      const row = target(change.name);
      const above = rows.filter((r) => r.index < row.index).at(-1);
      const [cells = []] = table.splice(row.index, 1);
      return {
        ...done({ kind: "deleteRow", row: row.index }),
        removed: {
          name: row.name,
          value: row.value,
          index: row.index,
          previous: above ? { name: above.name, index: above.index } : null,
          others: rows.filter((r) => sameDetail(r.name, row.name)).length - 1,
          cells,
        },
      };
    }
    case "restore": {
      const { removed } = change;
      const same = rows.filter((r) => sameDetail(r.name, removed.name));
      // It is back already: a re-run after a lost answer, or the user typed it in the sheet.
      if (same.length > removed.others)
        throw new TrackerError("Duplicate", nameTaken(removed.name));
      const row = restoreIndex(removed, rows, table.length);
      const cells = withCell(
        withCell(removed.cells, cols.name, removed.name),
        cols.value,
        removed.value,
      );
      table.splice(row, 0, cells);
      return done({ kind: "insertRow", row, cells });
    }
  }
}
