// Tells the jobs from the user's own lines below them, such as a total (Excel HLD §7).
import { mapHeader } from "@/tracker/columns";
import { toLocalDate } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import type { StandardColumn } from "@/tracker/types";
import { DATE_COLUMNS } from "../ops/table-ops";
import { parseArea, type Area } from "../xlsx/a1";
import { formulaRefs, nameRefs, type FormulaRef } from "../xlsx/formula-refs";
import { FIRST_JOB } from "../xlsx/row-map";
import { partsOf } from "../xlsx/row-moves";
import type { FormulaCell, Sheet } from "../xlsx/sheet";
import { sameName, type Workbook } from "../xlsx/workbook";
import { attr, textOf } from "../xlsx/xml";

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** Several rows of a column or more, starting above `row`; whole columns too. */
const covers = ({ area, range }: FormulaRef, row: number): boolean =>
  area.r1 === null ||
  ((area.r1 !== area.r2 || (range && area.c1 === area.c2)) && area.r1 < row);

/** "[Pay]" and "[[#Data],[Pay]]" are the cells of a table; "[#Headers]" or "[@Pay]" is one row of it. */
function isTableData(spec: string): boolean {
  const s = spec.replace(/'./g, ""); // an escaped character belongs to a column's name
  return /#(?:All|Data)/i.test(s) || !/[#@]/.test(s);
}

/** Whether a formula is over several rows of the main tab, whichever way it names them. */
function summing(book: Workbook, main: Sheet): (f: FormulaCell) => boolean {
  const onMain = (ref: FormulaRef, home: string | null): boolean =>
    sameName(ref.sheet ?? home ?? "", main.name);
  const tables = new Map<string, Area>();
  for (const part of partsOf(book, main.part, "table")) {
    const root = book.pkg.xml(part)?.root;
    const area = parseArea((root && attr(root, "ref")) ?? "");
    const name = root && (attr(root, "displayName") ?? attr(root, "name"));
    if (area && name) tables.set(name.toLowerCase(), area);
  }
  const names = new Map<string, FormulaRef[]>();
  for (const el of book.definedNames()) {
    const refs = formulaRefs(textOf(el)).filter((ref) => onMain(ref, null));
    if (refs.length > 0)
      names.set((attr(el, "name") ?? "").toLowerCase(), refs);
  }
  const named = (f: FormulaCell): boolean =>
    nameRefs(f.text).some(({ name, spec }) => {
      if (spec === null)
        return names.get(name.toLowerCase())?.some((r) => covers(r, f.row));
      // Inside the table it is a calculated column, such as a share of the sum.
      const table = tables.get(name.toLowerCase());
      return table !== undefined && f.row > table.r2 && isTableData(spec);
    });
  return (f) =>
    formulaRefs(f.text).some((r) => onMain(r, main.name) && covers(r, f.row)) ||
    (tables.size + names.size > 0 && named(f));
}

/**
 * The last job row; 1 without jobs. Below it can stand the user's own lines: a
 * total, and what is worked out from one ("=F6*12").
 */
export function lastJob(
  book: Workbook,
  main: Sheet,
  table: readonly Cell[][],
  formulas: readonly FormulaCell[],
): number {
  const { columns } = mapHeader(table[0] ?? []);
  const sumsUp = summing(book, main);

  /** `totals`: the formulas of the row that sum up. */
  const isJob = (row: number, totals: readonly FormulaCell[]): boolean => {
    /** The cell, unless it is empty or itself a total. */
    const own = (name: StandardColumn): Cell => {
      const col = columns[name];
      if (col === undefined || totals.some((f) => f.col - 1 === col))
        return null;
      const cell = table[row - 1]?.[col] ?? null;
      return text(cell) === "" ? null : cell;
    };
    const names = [own("Company"), own("Title")].filter((c) => c !== null);
    if (names.length === 2) return true;
    const status = own("Status") !== null;
    const dates = DATE_COLUMNS.map(own).filter((c) => c !== null);
    if (totals.length === 0)
      return names.length === 1 || status || dates.length > 0;
    // The label of a total can stand in any column, so a text there says little.
    return (
      names.length === 1 &&
      (status || dates.some((c) => toLocalDate(c) !== undefined))
    );
  };

  const byRow = new Map<number, FormulaCell[]>();
  for (const f of formulas) byRow.set(f.row, [...(byRow.get(f.row) ?? []), f]);
  const totalsOf = new Map<number, FormulaCell[]>();
  const lines = new Set<number>();
  /** Worked out from a line above; one that reads its own row too is about that row. */
  const follows = (f: FormulaCell): boolean => {
    const rows = formulaRefs(f.text)
      .filter((r) => sameName(r.sheet ?? main.name, main.name))
      .filter(({ area }) => area.r1 !== null && area.r1 === area.r2)
      .map(({ area }) => area.r1 as number);
    return !rows.includes(f.row) && rows.some((r) => r < f.row && lines.has(r));
  };
  // From the top, so that a line is known before those worked out from it.
  for (const [row, list] of [...byRow].sort(([a], [b]) => a - b)) {
    const totals = list.filter((f) => sumsUp(f) || follows(f));
    totalsOf.set(row, totals);
    if (totals.length > 0 && !isJob(row, totals)) lines.add(row);
  }

  for (let row = table.length; row >= FIRST_JOB; row--)
    if (isJob(row, totalsOf.get(row) ?? [])) return row;
  return FIRST_JOB - 1;
}
