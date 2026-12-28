/**
 * One change to the My details tab as one edit (my-details LLD §3.3), shared by
 * both backends. Pure: it never mutates its input, and a refusal throws a
 * TrackerError and produces no edit.
 */
import {
  detailNameError,
  detailValueError,
  duplicateDetail,
  missingDetail,
  parseDetails,
  readDetailsTable,
  seedDetailsTable,
  type Detail,
  type DetailChange,
  type DetailResult,
  type DetailsTable,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";

/** What to do to the tab; rows and columns are 0-based, the header is row 0. */
export type DetailsEdit =
  | { kind: "none" }
  | { kind: "seed"; table: Cell[][] }
  | { kind: "cell"; row: number; column: number; text: string }
  | { kind: "append"; row: number; cells: Cell[] }
  | { kind: "delete"; row: number }
  | { kind: "insert"; row: number; cells: Cell[]; data?: string };

type Listed = DetailsTable["rows"][number];

const find = (t: DetailsTable, name: string): Listed | undefined =>
  t.rows.find((r) => fold(r.name) === fold(name));

function need(t: DetailsTable, name: string): Listed {
  const row = find(t, name);
  if (row === undefined)
    throw new TrackerError("RowNotFound", missingDetail(name));
  return row;
}

/** The trimmed name, refused when it cannot be one or another row has it. */
function checkName(t: DetailsTable, typed: string, own?: Listed): string {
  const error = detailNameError(typed);
  if (error !== null) throw new TrackerError("SchemaInvalid", error);
  const taken = find(t, typed);
  if (taken !== undefined && taken !== own)
    throw new TrackerError("Duplicate", duplicateDetail(typed));
  return typed.trim();
}

function checkValue(typed: string): string {
  const error = detailValueError(typed);
  if (error !== null) throw new TrackerError("SchemaInvalid", error);
  return typed.trim();
}

/** A sheet row holding the detail in the tab's own columns. */
function rowCells(columns: DetailsTable["columns"], d: Detail): Cell[] {
  const cells: Cell[] = Array.from(
    { length: Math.max(columns.name, columns.value) + 1 },
    () => "",
  );
  cells[columns.name] = d.name;
  cells[columns.value] = d.value;
  return cells;
}

function removedFrom(t: DetailsTable, row: Listed): RemovedDetail {
  const above = t.rows.findLast((r) => r.row < row.row);
  return {
    name: row.name,
    value: row.value,
    after: above?.name ?? null,
    offset: row.row - (above?.row ?? 0),
    row: row.row,
  };
}

/** The row a removed detail goes back to: relative to the detail that was above it. */
function restoredRow(t: DetailsTable, r: RemovedDetail): number {
  const above = r.after === null ? 0 : find(t, r.after)?.row;
  const row = above === undefined ? r.row : above + r.offset;
  return Math.min(Math.max(row, 1), t.lastRow + 1);
}

/** The edit on a tab that has a header row. */
function editOf(
  table: Cell[][],
  change: DetailChange,
): { edit: DetailsEdit; removed?: RemovedDetail } {
  const t = readDetailsTable(table);
  switch (change.kind) {
    case "set": {
      const own = need(t, change.name);
      const text =
        change.field === "name"
          ? checkName(t, change.text, own)
          : checkValue(change.text);
      return own[change.field] === text
        ? { edit: { kind: "none" } }
        : {
            edit: {
              kind: "cell",
              row: own.row,
              column: t.columns[change.field],
              text,
            },
          };
    }
    case "add": {
      const d = {
        name: checkName(t, change.name),
        value: checkValue(change.value),
      };
      return {
        edit: {
          kind: "append",
          row: t.lastRow + 1,
          cells: rowCells(t.columns, d),
        },
      };
    }
    case "remove": {
      const row = need(t, change.name);
      return {
        edit: { kind: "delete", row: row.row },
        removed: removedFrom(t, row),
      };
    }
    case "restore":
      return {
        edit: {
          kind: "insert",
          row: restoredRow(t, change),
          cells: rowCells(t.columns, change),
          ...(change.data !== undefined ? { data: change.data } : {}),
        },
      };
  }
}

/** The change on the seeded table of a missing or blank tab: a predefined name that comes back only gets its value. */
function seededEdit(
  seed: Cell[][],
  change: DetailChange,
): ReturnType<typeof editOf> {
  return change.kind === "restore" &&
    find(readDetailsTable(seed), change.name) !== undefined
    ? editOf(seed, {
        kind: "set",
        name: change.name,
        field: "value",
        text: change.value,
      })
    : editOf(seed, change);
}

/**
 * The one edit that makes `change`, and the details as the next read lists them.
 * RowNotFound, Duplicate or SchemaInvalid when it is refused.
 */
export function changeDetail(
  table: Cell[][] | undefined,
  change: DetailChange,
): DetailResult & { edit: DetailsEdit } {
  const blank = readDetailsTable(table).blank;
  const base = blank ? seedDetailsTable() : (table ?? []);
  const { edit, removed } = blank
    ? seededEdit(base, change)
    : editOf(base, change);
  const after = applyDetailsEdit(base, edit);
  return {
    edit: blank && edit.kind !== "none" ? { kind: "seed", table: after } : edit,
    details: parseDetails(after),
    ...(removed !== undefined ? { removed } : {}),
  };
}

/** A copy of the table with the edit made. */
export function applyDetailsEdit(
  table: Cell[][] | undefined,
  edit: DetailsEdit,
): Cell[][] {
  const next = (table ?? []).map((r) => [...r]);
  switch (edit.kind) {
    case "none":
      return next;
    case "seed":
      return edit.table.map((r) => [...r]);
    case "cell": {
      const row = (next[edit.row] ??= []);
      while (row.length < edit.column) row.push("");
      row[edit.column] = edit.text;
      return next;
    }
    case "append":
      // The rows below the last text are blank, so the place may exist already.
      while (next.length < edit.row) next.push([]);
      next[edit.row] = [...edit.cells];
      return next;
    case "delete":
      next.splice(edit.row, 1);
      return next;
    case "insert":
      while (next.length < edit.row) next.push([]);
      next.splice(edit.row, 0, [...edit.cells]);
      return next;
  }
}
