/** The tabs of a workbook as a `TrackerDocument` (excel HLD §4.1, excel LLD §4.4). */
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";
import { typedCells } from "../ops/formula-cells";
import type { SideTab } from "../ops/tabs";
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import { readCell } from "./ooxml/cells";
import { displayText } from "./ooxml/number-format";
import { parseArea } from "./ooxml/refs";
import type { Workbook } from "./ooxml/workbook";

/** Days between the two date systems of the format. */
export const DAYS_1904 = 1462;

const isBlank = (v: Cell | undefined): boolean => String(v ?? "").trim() === "";

/** Cells by row and column, without blank cells and rows at the end. */
function tableOf(wb: Workbook, path: string): Cell[][] {
  const table: Cell[][] = [];
  for (const { number, cells } of wb.sheet(path).eachRow()) {
    const row: Cell[] = [];
    for (const { col, el } of cells) {
      const value = readCell(el, wb.strings);
      if (isBlank(value)) continue;
      while (row.length < col - 1) row.push("");
      row[col - 1] = value;
    }
    if (row.length === 0) continue;
    while (table.length < number - 1) table.push([]);
    table[number - 1] = row;
  }
  return table;
}

/** "rowIndex:columnIndex" of the cells a formula fills, also those beside the one that holds it. */
function formulaCells(wb: Workbook, path: string): Set<string> {
  const found = new Set<string>();
  for (const { number, cells } of wb.sheet(path).eachRow())
    for (const { col, el } of cells) {
      const f = el.child("f");
      if (f === undefined) continue;
      found.add(`${number - 1}:${col - 1}`);
      const type = f.attr("t");
      const area =
        type === "array" || type === "dataTable"
          ? parseArea(f.attr("ref") ?? "")
          : null;
      if (area && area.top === area.bottom)
        for (let c = area.left; c <= area.right; c++)
          found.add(`${area.top - 1}:${c - 1}`);
    }
  return found;
}

export function readTracker(
  wb: Workbook,
  main: string,
  sides: Partial<Record<SideTab, string>>,
): TrackerDocument {
  const table = tableOf(wb, main);
  if (wb.date1904) {
    const { columns } = mapHeader(table[0] ?? []);
    const dates = DATE_COLUMNS.map((c) => columns[c]);
    for (const row of table.slice(1))
      for (const c of dates)
        if (c !== undefined && typeof row[c] === "number")
          row[c] = row[c] + DAYS_1904;
  }
  const typed = typedCells(table);
  const sheet = wb.sheet(main);
  for (const key of typed.keys()) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    const value = table[r]?.[c];
    typed.set(
      key,
      typeof value === "number"
        ? displayText(
            value,
            wb.styles.numberFormat(sheet.styleAt(r + 1, c + 1)),
            wb.date1904,
          )
        : value === true
          ? "TRUE"
          : "FALSE",
    );
  }
  const side = (path: string | undefined): Cell[][] =>
    path === undefined ? [] : tableOf(wb, path);
  const categories = side(sides.categories);
  if (sides.categories !== undefined)
    // The colour is the cell's fill, whatever text it has.
    for (let i = 1; i < categories.length; i++) {
      const row = (categories[i] ??= []);
      while (row.length < 2) row.push("");
      row[1] =
        wb.styles.fillColor(wb.sheet(sides.categories).styleAt(i + 1, 2)) ?? "";
    }
  const formulas = formulaCells(wb, main);
  return {
    tables: {
      main: table,
      statuses: side(sides.statuses),
      settings: side(sides.settings),
      categories,
    },
    rules: [],
    ...(formulas.size > 0 ? { formulas } : {}),
    ...(typed.size > 0 ? { typed } : {}),
  };
}
