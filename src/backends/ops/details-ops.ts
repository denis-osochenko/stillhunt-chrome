/** My details writes over the tab's rows, shared by every backend. Pure. */
import {
  detailsTable,
  goneError,
  isBlankTab,
  nameError,
  parseDetails,
  sameName,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";

/** The one write a change needs; rows and columns are 0-based, the header is row 0. */
export type DetailEdit =
  | { type: "cell"; row: number; col: number; text: string }
  | { type: "insert"; row: number; cells: string[] }
  | { type: "delete"; row: number }
  | { type: "none" };

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** The tab to change: the rows as read, or a new tab with the predefined names when it is missing or blank. */
export const detailsBase = (
  table: Cell[][] | undefined,
): { table: Cell[][]; created: boolean } =>
  table === undefined || isBlankTab(table)
    ? { table: detailsTable(), created: true }
    : { table, created: false };

/** Index of the row that counts for `name`; RowNotFound when no row has it. */
function rowOf(table: Cell[][], name: string): number {
  const i = table.findIndex((r, n) => n > 0 && sameName(text(r[0]), name));
  if (i < 0) throw new TrackerError("RowNotFound", goneError(name));
  return i;
}

function requireFree(table: Cell[][], name: string): void {
  const others = (parseDetails(table) ?? []).map((d: Detail) => d.name);
  const invalid = nameError(name, others);
  if (invalid !== null)
    throw new TrackerError(
      name.trim() === "" ? "SchemaInvalid" : "Duplicate",
      invalid,
    );
}

/** Where a removed row goes back: below the row it stood below, else at its old place. */
function placeOf(
  table: Cell[][],
  { after, index }: { after: string; index?: number },
): number {
  if (after !== "") {
    if (index !== undefined && sameName(text(table[index - 1]?.[0]), after))
      return index;
    const i = table.findIndex((r, n) => n > 0 && sameName(text(r[0]), after));
    if (i >= 0) return i + 1;
  }
  if (index !== undefined) return Math.max(1, index);
  return after === "" ? 1 : Math.max(1, table.length);
}

/** Plans `change` on `table`; throws (RowNotFound, Duplicate, SchemaInvalid) and changes nothing when it cannot be done. */
export function planDetail(table: Cell[][], change: DetailChange): DetailEdit {
  switch (change.kind) {
    case "rename": {
      const row = rowOf(table, change.name);
      const to = change.to.trim();
      if (!sameName(change.name, to) || to === "") requireFree(table, to);
      if (text(table[row]?.[0]) === to) return { type: "none" };
      return { type: "cell", row, col: 0, text: to };
    }
    case "value": {
      const row = rowOf(table, change.name);
      const value = change.value.trim();
      if (text(table[row]?.[1]) === value) return { type: "none" };
      return { type: "cell", row, col: 1, text: value };
    }
    case "add": {
      const name = change.detail.name.trim();
      requireFree(table, name);
      return {
        type: "insert",
        row: Math.max(1, table.length),
        cells: [name, change.detail.value.trim()],
      };
    }
    case "remove":
      return { type: "delete", row: rowOf(table, change.name) };
    case "restore":
      return {
        type: "insert",
        row: placeOf(table, change),
        cells: [change.detail.name, change.detail.value],
      };
  }
}

/** A copy of `table` with the edit done. */
export function applyDetailEdit(table: Cell[][], edit: DetailEdit): Cell[][] {
  const out = table.map((r) => [...r]);
  switch (edit.type) {
    case "cell": {
      const row = (out[edit.row] ??= []);
      while (row.length < edit.col) row.push("");
      row[edit.col] = edit.text;
      break;
    }
    case "insert":
      while (out.length < edit.row) out.push([]);
      out.splice(edit.row, 0, [...edit.cells]);
      break;
    case "delete":
      out.splice(edit.row, 1);
      break;
    case "none":
      break;
  }
  return out;
}
