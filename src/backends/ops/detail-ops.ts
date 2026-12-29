/**
 * What one change to the details does to their tab (my-details HLD §3, §4): which
 * cells are written, or which row is deleted or inserted. Pure and shared by the
 * backends, so both follow the same rules. Every plan is made on a fresh read, and
 * a repeated change finds its own result and plans nothing.
 */
import { TrackerError } from "@/errors";
import {
  detailsTable,
  goneMessage,
  isBlankTab,
  readDetailTab,
  sameDetail,
  takenMessage,
  type DetailOp,
  type DetailRow,
  type DetailTab,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";

export interface DetailCell {
  col: number;
  value: string;
}

export type DetailEdit =
  | { kind: "none" }
  /** Writes these cells of one row; the row may lie below the last one. */
  | { kind: "cells"; row: number; cells: DetailCell[] }
  | { kind: "delete"; row: number; removed: RemovedDetail }
  | { kind: "insert"; row: number; removed: RemovedDetail };

export interface DetailPlan {
  /** The tab is missing or blank: it gets the predefined names in the same write. */
  seed: boolean;
  /** The table the edit applies to: the tab as read, or the predefined one. */
  table: Cell[][];
  edit: DetailEdit;
}

const NONE: DetailEdit = { kind: "none" };
const text = (c: Cell | undefined): string => String(c ?? "").trim();

const gone = (name: string): never => {
  throw new TrackerError("RowNotFound", goneMessage(name));
};
const taken = (name: string): never => {
  throw new TrackerError("Duplicate", takenMessage(name));
};

/** The first row below everything with content; unticked checkboxes of other columns are not content. */
function firstFreeRow(table: Cell[][], tab: DetailTab): number {
  for (let r = table.length - 1; r > 0; r--) {
    const used = (table[r] ?? []).some((c, col) => {
      const shown = text(c);
      const own = col === tab.nameCol || col === tab.valueCol;
      return shown !== "" && (own || shown.toUpperCase() !== "FALSE");
    });
    if (used) return r + 1;
  }
  return 1;
}

const rowsNamed = (table: Cell[][], tab: DetailTab, name: string): number =>
  table.filter((r, i) => i > 0 && sameDetail(text(r[tab.nameCol]), name))
    .length;

function planRemoval(
  table: Cell[][],
  tab: DetailTab,
  row: DetailRow | undefined,
  op: DetailOp & { type: "removeDetail" },
  kept: RemovedDetail | undefined,
): DetailEdit {
  // `kept`: an earlier try sent the delete, and its answer may have been lost.
  if (kept && rowsNamed(table, tab, op.name) < kept.twins) return NONE;
  if (row === undefined) return gone(op.name);
  if (kept && row.value !== kept.value)
    throw new TrackerError(
      "Conflict",
      `“${row.name}” was changed in your sheet, so it was not removed.`,
    );
  const above = tab.rows.filter((r) => r.index < row.index).at(-1);
  return {
    kind: "delete",
    row: row.index,
    removed: {
      name: row.name,
      value: row.value,
      after: above?.name ?? null,
      offset: row.index - (above?.index ?? 0),
      twins: rowsNamed(table, tab, row.name),
      rowIndex: row.index,
      cells: (table[row.index] ?? []).map((c) => String(c ?? "")),
    },
  };
}

function planRestore(
  table: Cell[][],
  tab: DetailTab,
  removed: RemovedDetail,
): DetailEdit {
  const { name, value, after, offset, twins, rowIndex } = removed;
  if (rowsNamed(table, tab, name) >= twins) {
    const same = table.some(
      (r, i) =>
        i > 0 &&
        sameDetail(text(r[tab.nameCol]), name) &&
        text(r[tab.valueCol]) === value,
    );
    return same ? NONE : taken(name);
  }
  const end = firstFreeRow(table, tab);
  const above =
    after === null
      ? { index: 0 }
      : tab.rows.find((r) => sameDetail(r.name, after));
  if (above === undefined)
    return {
      kind: "insert",
      row: Math.min(Math.max(rowIndex, 1), end),
      removed,
    };
  // Never past the next detail, when ignored rows between them are gone.
  const below = tab.rows.find((r) => r.index > above.index)?.index ?? end;
  const at = Math.min(above.index + offset, below);
  return { kind: "insert", row: at, removed };
}

function planEdit(
  table: Cell[][],
  op: DetailOp,
  seed: boolean,
  kept: RemovedDetail | undefined,
): DetailEdit {
  const tab = readDetailTab(table);
  const find = (name: string): DetailRow | undefined =>
    tab.rows.find((r) => sameDetail(r.name, name));
  const { nameCol, valueCol } = tab;
  switch (op.type) {
    case "setDetail": {
      const row = find(op.name) ?? gone(op.name);
      if (row.value === op.value) return NONE;
      return {
        kind: "cells",
        row: row.index,
        cells: [{ col: valueCol, value: op.value }],
      };
    }
    case "renameDetail": {
      const row = find(op.name);
      const other = find(op.to);
      if (row === undefined)
        return other?.value === op.value ? NONE : gone(op.name);
      if (other !== undefined && other !== row) return taken(other.name);
      if (row.name === op.to) return NONE;
      return {
        kind: "cells",
        row: row.index,
        cells: [{ col: nameCol, value: op.to }],
      };
    }
    case "addDetail": {
      const row = find(op.name);
      if (row) return row.value === op.value ? NONE : taken(row.name);
      return {
        kind: "cells",
        row: firstFreeRow(table, tab),
        cells: [
          { col: nameCol, value: op.name },
          ...(op.value === "" ? [] : [{ col: valueCol, value: op.value }]),
        ],
      };
    }
    case "removeDetail":
      return planRemoval(table, tab, find(op.name), op, kept);
    case "restoreDetail": {
      // The tab was deleted after the removal: the detail goes back into a new one.
      const { name, value } = op.row;
      if (seed && find(name))
        return planEdit(table, { type: "setDetail", name, value }, seed, kept);
      return planRestore(table, tab, op.row);
    }
  }
}

/** Plans `op` on the tab as just read; undefined when there is none. Throws RowNotFound, Duplicate or Conflict. */
export function planDetailOp(
  table: Cell[][] | undefined,
  op: DetailOp,
  kept?: RemovedDetail,
): DetailPlan {
  const seed = table === undefined || isBlankTab(table);
  const base: Cell[][] = seed ? detailsTable() : table;
  return { seed, table: base, edit: planEdit(base, op, seed, kept) };
}

/** The table after `edit`; the input is not changed. */
export function applyDetailEdit(table: Cell[][], edit: DetailEdit): Cell[][] {
  const out = table.map((r) => [...r]);
  if (edit.kind === "delete") out.splice(edit.row, 1);
  if (edit.kind === "insert") out.splice(edit.row, 0, [...edit.removed.cells]);
  if (edit.kind === "cells") {
    while (out.length <= edit.row) out.push([]);
    const row = out[edit.row] as Cell[];
    for (const { col, value } of edit.cells) {
      while (row.length <= col) row.push("");
      row[col] = value;
    }
  }
  return out;
}
