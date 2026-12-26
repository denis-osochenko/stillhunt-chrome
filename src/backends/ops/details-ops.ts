/** What a change of My details does to the tab's rows (my-details HLD §4). Pure; both backends run the plan on a fresh read. */
import {
  detailColumns,
  findDetail,
  goneMessage,
  nameProblem,
  oneLine,
  placedDetails,
  seedDetailsTable,
  takenMessage,
  valueProblem,
  type Detail,
  type DetailChange,
  type PlacedDetail,
  type RemovedDetail,
  type SentChange,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import { isBlankTable } from "./settings-ops";

export interface DetailColumns {
  name: number;
  value: number;
}

/** The one edit a change needs. Rows and columns are 0-based, the header is row 0. */
export type DetailPlan =
  /** Nothing to write; `removed`: an earlier try took that row out. */
  | { kind: "none"; removed?: RemovedDetail }
  /** The tab is missing or blank: the whole new table. */
  | { kind: "seed"; table: Cell[][]; removed?: RemovedDetail }
  | { kind: "cell"; row: number; column: number; value: string }
  /** A new row; `row` is the table's length for one after the last. */
  | {
      kind: "insert";
      row: number;
      cells: Cell[];
      columns: DetailColumns;
      styled?: (object | null)[];
    }
  | { kind: "delete"; row: number; removed: RemovedDetail };

const NONE: DetailPlan = { kind: "none" };

function rowOf(rows: PlacedDetail[], name: string): PlacedDetail {
  const found = findDetail(rows, name);
  if (found === undefined)
    throw new TrackerError("RowNotFound", goneMessage(name));
  return found;
}

/** The cleaned name, or Duplicate (another detail has it) / SchemaInvalid. */
function checkedName(name: string, others: readonly Detail[]): string {
  const problem = nameProblem(name, others);
  if (problem !== null)
    throw new TrackerError(
      findDetail(others, name) ? "Duplicate" : "SchemaInvalid",
      problem,
    );
  return oneLine(name);
}

function checkedValue(value: string): string {
  const problem = valueProblem(value);
  if (problem !== null) throw new TrackerError("SchemaInvalid", problem);
  return oneLine(value);
}

/** A row with `name` and `value` in their columns and `extra` (by column) in the others. */
function rowCells(
  columns: DetailColumns,
  name: string,
  value: string,
  extra: Cell[] = [],
): Cell[] {
  const width = Math.max(columns.name + 1, columns.value + 1, extra.length);
  const cells: Cell[] = Array.from(
    { length: width },
    (_, c) => extra[c] ?? null,
  );
  cells[columns.name] = name;
  cells[columns.value] = value;
  return cells;
}

/** How many rows have this name, ignored ones included. */
function rowsNamed(table: Cell[][], name: string): number {
  const at = detailColumns(table).name;
  const key = fold(name);
  return table.filter((cells, row) => row > 0 && fold(cells[at]) === key)
    .length;
}

function planRemove(table: Cell[][], name: string): DetailPlan {
  const columns = detailColumns(table);
  const repeats = rowsNamed(table, name) - 1;
  const rows = placedDetails(table);
  const found = rowOf(rows, name);
  const above = rows[rows.indexOf(found) - 1];
  return {
    kind: "delete",
    row: found.row,
    removed: {
      name: found.name,
      value: found.value,
      after: above?.name ?? null,
      gap: found.row - (above?.row ?? 0),
      cells: (table[found.row] ?? []).map((c, i) =>
        i === columns.name || i === columns.value ? null : c,
      ),
      ...(repeats > 0 ? { repeats } : {}),
    },
  };
}

function planRestore(table: Cell[][], removed: RemovedDetail): DetailPlan {
  const columns = detailColumns(table);
  const rows = placedDetails(table);
  const above =
    removed.after === null ? { row: 0 } : findDetail(rows, removed.after);
  // More rows with the name than the removal left: it is back already, or was added again.
  if (rowsNamed(table, removed.name) > (removed.repeats ?? 0)) {
    const there = rowOf(rows, removed.name);
    if (there.value === removed.value) return NONE;
    throw new TrackerError("Duplicate", takenMessage(there.name));
  }
  return {
    kind: "insert",
    // Blank rows at the end are not in the table, so this can be past its last row.
    row: above ? above.row + removed.gap : Math.max(1, table.length),
    cells: rowCells(columns, removed.name, removed.value, removed.cells),
    columns,
    ...(removed.styled ? { styled: removed.styled } : {}),
  };
}

/** Whether a change that was sent before, without an answer, is in the sheet. */
function alreadyMade(
  table: Cell[][],
  rows: PlacedDetail[],
  change: DetailChange,
  sent: SentChange,
): boolean {
  if (change.kind === "add")
    return findDetail(rows, change.name)?.value === checkedValue(change.value);
  // The name it replaced can still show: a repeated one that was ignored before.
  if (change.kind === "rename")
    return findDetail(rows, change.to)?.name === oneLine(change.to);
  if (change.kind === "remove")
    return rowsNamed(table, change.name) <= (sent.removed?.repeats ?? 0);
  return false; // setValue and restore can tell by themselves
}

function planRow(
  table: Cell[][],
  change: DetailChange,
  sent: SentChange | null,
): DetailPlan {
  const rows = placedDetails(table);
  if (sent && alreadyMade(table, rows, change, sent))
    return sent.removed ? { kind: "none", removed: sent.removed } : NONE;
  if (change.kind === "restore") return planRestore(table, change.removed);
  if (change.kind === "remove") return planRemove(table, change.name);
  const columns = detailColumns(table);
  if (change.kind === "add") {
    const value = checkedValue(change.value);
    const name = checkedName(change.name, rows);
    return {
      kind: "insert",
      row: table.length,
      cells: rowCells(columns, name, value),
      columns,
    };
  }
  const found = rowOf(rows, change.name);
  const [column, value] =
    change.kind === "rename"
      ? [
          columns.name,
          checkedName(
            change.to,
            rows.filter((d) => d !== found),
          ),
        ]
      : [columns.value, checkedValue(change.value)];
  return (table[found.row]?.[column] ?? "") === value
    ? NONE
    : { kind: "cell", row: found.row, column, value };
}

/** Throws RowNotFound, Duplicate or SchemaInvalid when nothing may be written. `sent`: an earlier try was sent and may be in the sheet. */
export function planDetailChange(
  table: Cell[][],
  change: DetailChange,
  sent: SentChange | null = null,
): DetailPlan {
  if (!isBlankTable(table)) return planRow(table, change, sent);
  const seed: Cell[][] = seedDetailsTable();
  // The tab went away after the removal: its seed may already list the name.
  const onSeed: DetailChange =
    change.kind === "restore" &&
    findDetail(placedDetails(seed), change.removed.name)
      ? {
          kind: "setValue",
          name: change.removed.name,
          value: change.removed.value,
        }
      : change;
  const plan = planRow(seed, onSeed, null);
  if (plan.kind === "none") return NONE;
  return {
    kind: "seed",
    table: applyDetailPlan(seed, plan),
    ...(plan.kind === "delete" ? { removed: plan.removed } : {}),
  };
}

/** The table after the plan, as a copy. */
export function applyDetailPlan(table: Cell[][], plan: DetailPlan): Cell[][] {
  if (plan.kind === "seed") return plan.table.map((r) => [...r]);
  const out = table.map((r) => [...r]);
  if (plan.kind === "cell") {
    const row = (out[plan.row] ??= []);
    while (row.length < plan.column) row.push(null);
    row[plan.column] = plan.value;
  } else if (plan.kind === "insert") {
    while (out.length < plan.row) out.push([]);
    out.splice(plan.row, 0, [...plan.cells]);
  } else if (plan.kind === "delete") out.splice(plan.row, 1);
  return out;
}

/** What Undo needs, when the plan removes a detail. */
export const removedBy = (plan: DetailPlan): RemovedDetail | null =>
  "removed" in plan ? (plan.removed ?? null) : null;
