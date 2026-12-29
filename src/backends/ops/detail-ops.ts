/** What a change to the My details tab writes (my-details HLD §3, §5), shared by every backend. Pure. */
import { TrackerError } from "@/errors";
import {
  cleanDetail,
  countedRows,
  detailColumns,
  isBlankDetails,
  NAME_MISSING,
  nameGone,
  namedRows,
  nameTaken,
  sameName,
  seedDetailsTable,
  type DetailChange,
  type DetailRow,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";

/** A neighbour of a removed row: its name and the row it had. */
interface Anchor {
  name: string;
  row: number;
}

/** A removed row, kept so that Undo can put it back (D5). Plain JSON. */
export interface RemovedRow {
  row: number;
  name: string;
  value: string;
  /** Rows with this name before the removal, itself included. */
  copies: number;
  above: Anchor | null;
  below: Anchor | null;
  /** The header row at the time: the columns may have moved when the row goes back. */
  header: string[];
  /** The whole row as the backend stores it; only that backend reads it. */
  cells?: unknown[];
}

/** A change as the queue holds it; `restoreDetail` is made by the worker only. */
export type DetailOp =
  | DetailChange
  | {
      type: "restoreDetail";
      /** The token of the removal it undoes. */
      token: string;
      name: string;
      value: string;
      after: string | null;
      row: RemovedRow;
    };

const DETAIL_OPS: ReadonlySet<string> = new Set<DetailOp["type"]>([
  "editDetail",
  "addDetail",
  "removeDetail",
  "restoreDetail",
]);
export const isDetailOp = (op: { type: string }): op is DetailOp =>
  DETAIL_OPS.has(op.type);

/** What the queue knows about earlier tries of a change (D6). */
export interface DetailTry {
  /** An earlier try sent its write, which may have reached the sheet. */
  started: boolean;
  /** The row an earlier try of this removal was about to delete. */
  removed: RemovedRow | null;
  /** How many rows had the old name before an earlier try to change it. */
  copies?: number;
}

/** What a backend gets with a change. */
export interface DetailContext extends DetailTry {
  /** Called right before the write is sent, with the row it deletes or the rows that have the old name; when this fails, nothing is sent (D5, D6). */
  starting(removed?: RemovedRow, copies?: number): Promise<void>;
}

export const FIRST_TRY: DetailContext = {
  started: false,
  removed: null,
  starting: async () => {},
};

/** The one write a change comes to. Rows and columns are 0-based, the header is row 0. */
export type DetailPlan =
  | { kind: "none" }
  /** A missing or blank tab: the whole table (D7). */
  | { kind: "create"; table: string[][]; removed?: RemovedRow }
  | {
      kind: "cell";
      row: number;
      column: number;
      text: string;
      /** For a new name: the rows that have the old one. */
      copies?: number;
    }
  | { kind: "append"; row: number; name: string; value: string }
  | { kind: "delete"; row: number; removed: RemovedRow }
  | { kind: "insert"; row: number; removed: RemovedRow };

const NONE: DetailPlan = { kind: "none" };
const gone = (name: string): TrackerError =>
  new TrackerError("RowNotFound", nameGone(name));
const taken = (name: string): TrackerError =>
  new TrackerError("Duplicate", nameTaken(name));

/** The row after the last one that holds anything. */
function endRow(table: Cell[][]): number {
  let n = table.length;
  while (n > 1 && (table[n - 1] ?? []).every((c) => String(c ?? "") === ""))
    n--;
  return Math.max(n, 1);
}

/** Where a removed row goes back: with the neighbour it had, wherever that is now. */
function placeOf(table: Cell[][], r: RemovedRow): number {
  const rows = countedRows(table);
  const now = (a: Anchor | null): DetailRow | undefined =>
    a === null ? undefined : rows.find((x) => sameName(x.name, a.name));
  const above = now(r.above);
  const below = now(r.below);
  let row = r.row;
  if (above !== undefined && r.above !== null) row += above.row - r.above.row;
  // The removal itself moved everything below up by one.
  else if (below !== undefined && r.below !== null)
    row += below.row - (r.below.row - 1);
  // In front of a repeat of its name, or the repeat would count.
  const repeat = rows.find((x) => sameName(x.name, r.name));
  if (repeat !== undefined) row = Math.min(row, repeat.row);
  return Math.max(1, Math.min(row, endRow(table)));
}

function planOnTable(table: Cell[][], op: DetailOp, t: DetailTry): DetailPlan {
  const rows = countedRows(table);
  const find = (name: string): DetailRow | undefined =>
    rows.find((r) => sameName(r.name, name));
  const row = find(op.name);
  const copies = (): number =>
    namedRows(table).filter((r) => sameName(r.name, op.name)).length;

  switch (op.type) {
    case "editDetail": {
      const text = cleanDetail(op.text);
      if (op.field === "name") {
        if (fold(text) === "")
          throw new TrackerError("SchemaInvalid", NAME_MISSING);
        const other = find(text);
        if (row === undefined) {
          if (t.started && other !== undefined) return NONE;
          throw gone(op.name);
        }
        if (other !== undefined && other !== row) {
          // The old name is that of a repeat, which counts now that the first row has the new one.
          if (t.started && copies() < (t.copies ?? 0)) return NONE;
          throw taken(other.name);
        }
      }
      if (row === undefined) throw gone(op.name);
      if (row[op.field] === text) return NONE;
      const column = detailColumns(table)[op.field];
      return {
        kind: "cell",
        row: row.row,
        column,
        text,
        ...(op.field === "name" ? { copies: copies() } : {}),
      };
    }
    case "addDetail": {
      const name = cleanDetail(op.name);
      const value = cleanDetail(op.value);
      if (fold(name) === "")
        throw new TrackerError("SchemaInvalid", NAME_MISSING);
      if (row !== undefined) {
        if (t.started && row.value === value) return NONE;
        throw taken(row.name);
      }
      return { kind: "append", row: endRow(table), name, value };
    }
    case "removeDetail": {
      if (t.removed !== null && copies() < t.removed.copies) return NONE;
      if (row === undefined) {
        if (t.started) return NONE;
        throw gone(op.name);
      }
      const at = rows.indexOf(row);
      const anchor = (r: DetailRow | undefined): Anchor | null =>
        r === undefined ? null : { name: r.name, row: r.row };
      const removed: RemovedRow = {
        row: row.row,
        name: row.name,
        value: row.value,
        copies: copies(),
        above: anchor(rows[at - 1]),
        below: anchor(rows[at + 1]),
        header: (table[0] ?? []).map((c) => String(c ?? "")),
      };
      return { kind: "delete", row: row.row, removed };
    }
    case "restoreDetail": {
      if (row !== undefined && copies() >= op.row.copies) {
        if (row.value === op.row.value) return NONE;
        throw taken(row.name);
      }
      return { kind: "insert", row: placeOf(table, op.row), removed: op.row };
    }
  }
}

/**
 * The write `op` comes to on a fresh read of the tab. RowNotFound, Duplicate or
 * SchemaInvalid: nothing is written.
 */
export function planDetailOp(
  table: Cell[][],
  op: DetailOp,
  t: DetailTry = FIRST_TRY,
): DetailPlan {
  if (!isBlankDetails(table)) return planOnTable(table, op, t);
  // Undo fills the removed detail in: the predefined row of its name does not stand in its way.
  const seed = seedDetailsTable().filter(
    ([name = ""], i) =>
      i === 0 ||
      op.type !== "restoreDetail" ||
      op.value === "" ||
      !sameName(name, op.name),
  );
  const plan = planOnTable(seed, op, t);
  if (plan.kind === "none") return plan;
  return {
    kind: "create",
    table: applyDetailPlan(seed, plan).map((r) => r.map((c) => String(c))),
    ...(plan.kind === "delete" ? { removed: plan.removed } : {}),
  };
}

/** A row that holds only a name and a value, where `table` has those columns. */
export function detailCells(
  table: Cell[][],
  name: string,
  value: string,
): string[] {
  const at = detailColumns(table);
  const cells = Array.from(
    { length: Math.max(at.name, at.value) + 1 },
    () => "",
  );
  cells[at.name] = name;
  cells[at.value] = value;
  return cells;
}

/**
 * The stored cells of a removed row under the columns the tab has now. A cell
 * whose column is gone is left out.
 */
export function cellsUnderHeader<T>(
  table: Cell[][],
  removed: RemovedRow,
  cells: readonly T[],
): (T | undefined)[] {
  const was = detailColumns([removed.header]);
  const at = detailColumns(table);
  const then = removed.header.map(fold);
  const now = (table[0] ?? []).map(fold);
  const out: (T | undefined)[] = [];
  const put = (to: number, cell: T | undefined): void => {
    if (to < 0 || cell === undefined || out[to] !== undefined) return;
    while (out.length < to) out.push(undefined);
    out[to] = cell;
  };
  put(at.name, cells[was.name]);
  put(at.value, cells[was.value]);
  cells.forEach((cell, i) => {
    if (i === was.name || i === was.value) return;
    const title = then[i] ?? "";
    put(title === (now[i] ?? "") ? i : now.indexOf(title), cell);
  });
  return out;
}

/** The table after the write. `restored` is the whole row an insert puts back. */
export function applyDetailPlan(
  table: Cell[][],
  plan: DetailPlan,
  restored?: Cell[],
): Cell[][] {
  const out = table.map((r) => [...r]);
  switch (plan.kind) {
    case "none":
      break;
    case "create":
      return plan.table;
    case "cell": {
      const cells = (out[plan.row] ??= []);
      while (cells.length < plan.column) cells.push("");
      cells[plan.column] = plan.text;
      break;
    }
    case "append":
      out.splice(plan.row, 1, detailCells(table, plan.name, plan.value));
      break;
    case "delete":
      out.splice(plan.row, 1);
      break;
    case "insert":
      out.splice(
        plan.row,
        0,
        restored ?? detailCells(table, plan.removed.name, plan.removed.value),
      );
      break;
  }
  return out;
}
