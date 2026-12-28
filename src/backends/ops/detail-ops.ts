/**
 * The changes to the My details tab as one pure function (my-details HLD §6). Both backends run it on the
 * tab as freshly read; no cell outside `edits` is written.
 */
import { TrackerError } from "@/errors";
import {
  DETAILS_HEADER,
  DETAIL_TEXT,
  findDetailRow,
  isBlankDetails,
  nameProblem,
  parseDetails,
  seedDetailsTable,
  valueProblem,
  type DetailChange,
  type DetailResult,
  type ExtraCell,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";

/** Row and column indexes are 0-based, the header is row 0. */
export type DetailEdit =
  /** Text cells from `column` on. */
  | { type: "write"; row: number; column: number; values: string[] }
  /** The user's own cells, from `column` on. */
  | { type: "writeCells"; row: number; column: number; cells: ExtraCell[] }
  /** A blank row at this index; rows from it on move down. */
  | { type: "insertRow"; row: number }
  | { type: "deleteRow"; row: number };

export interface DetailsOutcome {
  /** The tab after the change. */
  table: Cell[][];
  /** What a backend writes, in order; empty = nothing. */
  edits: DetailEdit[];
  /** The tab was missing or blank: `edits` write the whole table. */
  seeded: boolean;
  result: DetailResult;
}

const raw = (c: Cell | undefined): string => String(c ?? "");
/** Columns from this index on are the user's. */
const OWN = DETAILS_HEADER.length;
const text = (c: Cell | undefined): string => raw(c).trim();

/** The index after the last row that holds anything in any column, below the header at the least. */
function endOf(table: Cell[][]): number {
  const last = table.findLastIndex((row) => row.some((c) => text(c) !== ""));
  return Math.max(last + 1, 1);
}

export function applyDetailEdits(
  table: Cell[][],
  edits: readonly DetailEdit[],
): Cell[][] {
  const next = structuredClone(table);
  for (const e of edits) {
    if (e.type === "deleteRow") {
      next.splice(e.row, 1);
      continue;
    }
    while (next.length < e.row) next.push([]);
    if (e.type === "insertRow") {
      next.splice(e.row, 0, []);
      continue;
    }
    const cells = next[e.row] ?? [];
    while (cells.length < e.column) cells.push("");
    const values = e.type === "write" ? e.values : e.cells.map((c) => c.value);
    cells.splice(e.column, values.length, ...values);
    next[e.row] = cells;
  }
  return next;
}

/**
 * The 0-based index a removed row goes back to (my-details HLD §6): its old `row` (1-based, 0 = unknown) while
 * the detail named `after` is still the one before it, else directly below that detail, else the end.
 */
export function restorePlace(
  table: Cell[][],
  row: number,
  after: string | null,
): number {
  const anchor = after === null ? 0 : findDetailRow(table, after);
  if (anchor < 0) return endOf(table);
  const i = row - 1;
  const clear = !parseDetails(table).some(
    (d) => d.row - 1 > anchor && d.row - 1 < i,
  );
  return anchor < i && clear ? i : anchor + 1;
}

function check(problem: string | null): void {
  if (problem !== null) throw new TrackerError("SchemaInvalid", problem);
}

function targetRow(
  table: Cell[][],
  name: string,
): { row: number; cells: Cell[] } {
  const row = findDetailRow(table, name);
  const cells = table[row];
  if (cells === undefined)
    throw new TrackerError("DetailNotFound", DETAIL_TEXT.gone(name));
  return { row, cells };
}

/** Refuses when more than `expected` rows have the name. */
function requireFree(table: Cell[][], name: string, expected = 0): void {
  if (rowsNamed(table, name) <= expected) return;
  const spelled = text(table[findDetailRow(table, name)]?.[0]);
  throw new TrackerError("DetailExists", DETAIL_TEXT.taken(spelled));
}

function rowsNamed(table: Cell[][], name: string): number {
  const key = fold(name);
  return table.filter((cells, i) => i > 0 && fold(cells[0]) === key).length;
}

/** One cell, or nothing when it already holds the text. */
function writeCell(
  cells: Cell[],
  row: number,
  column: number,
  value: string,
): DetailEdit[] {
  return raw(cells[column]) === value
    ? []
    : [{ type: "write", row, column, values: [value] }];
}

/** The row as it is deleted, so that a restore can put exactly this back. */
function removedDetail(
  table: Cell[][],
  row: number,
  cells: Cell[],
): RemovedDetail {
  const name = text(cells[0]);
  const above = parseDetails(table).filter((d) => d.row - 1 < row);
  const extra = cells.slice(OWN).map((c): ExtraCell => ({ value: c }));
  while (extra.length > 0 && raw(extra.at(-1)?.value) === "") extra.pop();
  const others = rowsNamed(table, name) - 1;
  return {
    name,
    value: raw(cells[1]),
    row: row + 1,
    after: above.at(-1)?.name ?? null,
    ...(extra.length > 0 ? { extra } : {}),
    ...(others > 0 ? { others } : {}),
  };
}

function editsFor(
  table: Cell[][],
  change: DetailChange,
): { edits: DetailEdit[]; result: DetailResult } {
  switch (change.kind) {
    case "rename": {
      const { row, cells } = targetRow(table, change.name);
      const to = change.to.trim();
      // Another spelling of its own name is no clash, also when an ignored row repeats that name.
      if (fold(to) !== fold(change.name)) requireFree(table, to);
      return { edits: writeCell(cells, row, 0, to), result: {} };
    }
    case "setValue": {
      const { row, cells } = targetRow(table, change.name);
      return {
        edits: writeCell(cells, row, 1, change.value.trim()),
        result: {},
      };
    }
    case "add": {
      requireFree(table, change.name);
      const values = [change.name.trim(), change.value.trim()];
      return {
        edits: [{ type: "write", row: endOf(table), column: 0, values }],
        result: {},
      };
    }
    case "remove": {
      const { row, cells } = targetRow(table, change.name);
      return {
        edits: [{ type: "deleteRow", row }],
        result: { removed: removedDetail(table, row, cells) },
      };
    }
    case "restore": {
      const { name, value, extra = [], others } = change;
      // Rows that repeated the name when it was removed are expected; one more means it is back already.
      requireFree(table, name, others);
      const row = restorePlace(table, change.row, change.after);
      return {
        edits: [
          { type: "insertRow", row },
          { type: "write", row, column: 0, values: [name, value] },
          ...(extra.length > 0
            ? [{ type: "writeCells", row, column: OWN, cells: extra } as const]
            : []),
        ],
        result: {},
      };
    }
  }
}

/** The limits hold for what the user enters, not for a target's name or a restored row (my-details HLD §5). */
function checkEntered(change: DetailChange): void {
  if (change.kind === "rename") check(nameProblem(change.to.trim(), []));
  if (change.kind === "add") check(nameProblem(change.name.trim(), []));
  if (change.kind === "add" || change.kind === "setValue")
    check(valueProblem(change.value.trim()));
  if (change.kind === "restore" && fold(change.name) === "")
    check(DETAIL_TEXT.noName);
}

/** What `change` does to the tab; a refusal throws a TrackerError before there is anything to write. */
export function changeDetails(
  table: Cell[][] | undefined,
  change: DetailChange,
): DetailsOutcome {
  checkEntered(change);
  const stored = table ?? [];
  const seeded = isBlankDetails(table);
  const current = seeded ? seedDetailsTable() : stored;
  const { edits, result } = editsFor(current, change);
  if (!seeded)
    return { table: applyDetailEdits(stored, edits), edits, seeded, result };
  // The tab holds none of the predefined rows yet, so all of them are written with the change in them.
  const whole: DetailEdit[] = [
    ...applyDetailEdits(current, edits).map((cells, row): DetailEdit => ({
      type: "write",
      row,
      column: 0,
      values: cells.slice(0, OWN).map(raw),
    })),
    ...edits.filter((e) => e.type === "writeCells"),
  ];
  return {
    table: applyDetailEdits(stored, whole),
    edits: whole,
    seeded,
    result,
  };
}
