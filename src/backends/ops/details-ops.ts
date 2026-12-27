/** One change to the My details tab as one step (my-details HLD §3). Pure; shared by both backends. */
import {
  cleanDetailText,
  detailColumns,
  detailRows,
  detailsTable,
  goneText,
  findDetail,
  isBlankDetails,
  nameProblem,
  takenText,
  valueProblem,
  type DetailChange,
  type RemovedDetail,
  type RenamedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import type { KeptDetail } from "../types";

/** Rows and columns are 0-based, header row 0. `cells` of an insert are the backend's own format. */
export type DetailStep =
  | { type: "none" }
  | { type: "cell"; row: number; col: number; value: string }
  | { type: "append"; row: number; cells: string[] }
  | { type: "delete"; row: number }
  | { type: "insert"; row: number; cells: unknown[] };

export interface DetailPlan {
  /** The tab is missing or blank: `base` with the step applied is its first content. */
  seeded: boolean;
  /** The table the step applies to. */
  base: Cell[][];
  step: DetailStep;
  /** For a removal: everything but the row's exact cells. */
  removed: Omit<RemovedDetail, "cells"> | null;
  /** For a rename. */
  renamed: RenamedDetail | null;
}

const NONE: DetailStep = { type: "none" };

/** A row with the name and value at the tab's columns. */
function newRow(base: Cell[][], name: string, value: string): string[] {
  const col = detailColumns(base[0]);
  const cells = new Array<string>(Math.max(col.name, col.value) + 1).fill("");
  cells[col.name] = name;
  cells[col.value] = value;
  return cells;
}

/** `text`, or SchemaInvalid with what is wrong with it. */
function checked(text: string, problem: string | null): string {
  if (problem !== null) throw new TrackerError("SchemaInvalid", problem);
  return text;
}

/** How many rows have the name, the ignored ones too. */
const countOf = (base: Cell[][], name: string): number => {
  const col = detailColumns(base[0]);
  return base.filter((r, i) => i > 0 && fold(r[col.name]) === fold(name))
    .length;
};

/** The row's cells but its name, as text, without blank ends. */
function restOf(base: Cell[][], row: number): string[] {
  const { name } = detailColumns(base[0]);
  const cells = (base[row] ?? [])
    .filter((_, i) => i !== name)
    .map((c) => String(c ?? ""));
  while (cells.at(-1) === "") cells.pop();
  return cells;
}
const sameCells = (a: string[], b: string[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The removed row's cells (null: none) at the columns the tab has now; a column that is gone is left out. */
function cellsNow(header: readonly Cell[] = [], r: RemovedDetail): unknown[] {
  const [now, then] = [detailColumns(header), detailColumns(r.header)];
  const from = new Map([
    [now.name, then.name],
    [now.value, then.value],
  ]);
  const free = (old: number) => ![...from.values()].includes(old);
  header.forEach((title, col) => {
    if (from.has(col) || fold(title) === "") return;
    const old = r.header.findIndex(
      (t, i) => free(i) && fold(t) === fold(title),
    );
    if (old >= 0) from.set(col, old);
  });
  // A column without a heading, or with a new one, is known by its place.
  r.cells.forEach((_, i) => {
    if (free(i) && !from.has(i)) from.set(i, i);
  });
  return Array.from(
    { length: Math.max(...from.keys()) + 1 },
    (_, col) => r.cells[from.get(col) ?? -1] ?? null,
  );
}

function restoreStep(
  base: Cell[][],
  change: Extract<DetailChange, { kind: "restore" }>,
  r: RemovedDetail | undefined,
  seeded: boolean,
): DetailStep {
  const rows = detailRows(base);
  const col = detailColumns(base[0]);
  const there = findDetail(rows, (r ?? change).name);
  // Nothing was kept: the removal never reached the tab.
  if (there && !r) return NONE;
  // More rows with the name than the removal left: it is back already, or somebody added it.
  if (there && r && countOf(base, r.name) > r.others) {
    if (there.value === r.value) return NONE;
    if (there.value === "")
      return { type: "cell", row: there.row, col: col.value, value: r.value };
    throw new TrackerError("Duplicate", takenText(there.name));
  }
  const { name, value, after } = r ?? change;
  const above = after === null ? { row: 0 } : findDetail(rows, after);
  const place = above
    ? above.row + 1 + (r?.skip ?? 0)
    : (r?.row ?? base.length);
  const row = Math.max(1, Math.min(place, base.length));
  // A new tab has only its own two columns.
  const cells =
    r && r.cells.length > 0 && !seeded
      ? cellsNow(base[0], r)
      : newRow(base, name, value);
  return { type: "insert", row, cells };
}

/**
 * What `change` does to a fresh copy of the tab; Duplicate, RowNotFound and SchemaInvalid mean nothing is written.
 * `kept`: the row an earlier try of this change, or the removal to undo, was about to write.
 */
export function planDetailChange(
  table: Cell[][],
  change: DetailChange,
  kept: KeptDetail = {},
): DetailPlan {
  const seeded = isBlankDetails(table);
  const base: Cell[][] = seeded ? detailsTable() : table;
  const rows = detailRows(base);
  const col = detailColumns(base[0]);
  const plan = (
    step: DetailStep,
    row: Partial<Pick<DetailPlan, "removed" | "renamed">> = {},
  ): DetailPlan => ({
    seeded,
    base,
    step,
    removed: null,
    renamed: null,
    ...row,
  });
  if (change.kind === "restore")
    return plan(restoreStep(base, change, kept.removed, seeded));
  // An earlier try has deleted the row; a row still there with the name is another one.
  if (
    change.kind === "remove" &&
    kept.removed &&
    countOf(base, change.name) <= kept.removed.others
  )
    return plan(NONE);

  const target = findDetail(rows, change.name);
  if (change.kind === "add") {
    const name = cleanDetailText(change.name);
    const value = cleanDetailText(change.value);
    checked(name, nameProblem(name, []));
    checked(value, valueProblem(value));
    if (target) {
      // Added by an earlier try whose answer was lost (my-details HLD §4.2).
      if (target.value === value) return plan(NONE);
      throw new TrackerError("Duplicate", takenText(target.name));
    }
    return plan({
      type: "append",
      row: base.length,
      cells: newRow(base, name, value),
    });
  }
  if (change.kind === "rename") {
    const to = cleanDetailText(change.to);
    checked(to, nameProblem(to, []));
    const taken = findDetail(rows, to);
    // An earlier try has renamed it; a row that has the old name now is another one.
    if (
      kept.renamed &&
      taken &&
      taken !== target &&
      sameCells(restOf(base, taken.row), kept.renamed.rest)
    )
      return plan(NONE);
    // A row with the new name may be somebody else's: it never counts as renamed (my-details HLD §4.2).
    if (
      !target ||
      (kept.renamed && countOf(base, change.name) <= kept.renamed.others)
    )
      throw new TrackerError("RowNotFound", goneText(change.name));
    if (taken && taken !== target)
      throw new TrackerError("Duplicate", takenText(taken.name));
    if (target.name === to) return plan(NONE);
    return plan(
      { type: "cell", row: target.row, col: col.name, value: to },
      {
        renamed: {
          others: countOf(base, target.name) - 1,
          rest: restOf(base, target.row),
        },
      },
    );
  }
  if (!target) throw new TrackerError("RowNotFound", goneText(change.name));
  if (change.kind === "setValue") {
    const value = cleanDetailText(change.value);
    checked(value, valueProblem(value));
    if (target.value === value) return plan(NONE);
    return plan({ type: "cell", row: target.row, col: col.value, value });
  }
  const above = rows[rows.indexOf(target) - 1];
  return plan(
    { type: "delete", row: target.row },
    {
      removed: {
        name: target.name,
        value: target.value,
        after: above?.name ?? null,
        skip: target.row - (above?.row ?? 0) - 1,
        row: target.row,
        others: countOf(base, target.name) - 1,
        header: (base[0] ?? []).map((c) => String(c ?? "")),
      },
    },
  );
}

/** `base` after `step`; an inserted row's cells must be plain cells. */
export function applyDetailStep(base: Cell[][], step: DetailStep): Cell[][] {
  const out = base.map((r) => [...r]);
  switch (step.type) {
    case "none":
      break;
    case "cell": {
      const row = (out[step.row] ??= []);
      while (row.length < step.col) row.push("");
      row[step.col] = step.value;
      break;
    }
    case "append":
      out.push([...step.cells]);
      break;
    case "delete":
      out.splice(step.row, 1);
      break;
    case "insert":
      out.splice(
        step.row,
        0,
        step.cells.map((c) => (c ?? "") as Cell),
      );
      break;
  }
  return out;
}
