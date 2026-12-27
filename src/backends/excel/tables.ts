/** A workbook as the tables the shared operations work on (`TrackerDocument`): rows from 0, the header first. */
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import {
  CATEGORIES_TITLE,
  SETTINGS_TITLE,
  STATUSES_TITLE,
} from "@/tracker/tab-titles";
import { typedCells } from "../ops/formula-cells";
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";
import type { Book, Tab } from "./xlsx/book";
import { DAYS_1904, readValue } from "./xlsx/cell-values";
import { formatNumber } from "./xlsx/number-format";
import { parseBox } from "./xlsx/refs";
import type { XmlElement } from "./xlsx/xml";

export type SideTab = "statuses" | "categories" | "settings";
export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  categories: CATEGORIES_TITLE,
  settings: SETTINGS_TITLE,
};
/** The column of the Categories tab whose fill is the colour, 1-based. */
export const COLOUR_COLUMN = 2;

export const text = (c: Cell | undefined): string => String(c ?? "").trim();

const styleOf = (cell: XmlElement): number => Number(cell.attr("s") ?? 0);

/** The values of a tab up to its last row that has one. */
function readTable(book: Book, tab: Tab | undefined): Cell[][] {
  const out: Cell[][] = [];
  if (tab === undefined) return out;
  for (const { row, col, cell } of book.grid(tab).cells()) {
    const value = readValue(cell, book.strings);
    if (text(value) === "") continue;
    while (out.length < row) out.push([]);
    const cells = out[row - 1] as Cell[];
    while (cells.length < col - 1) cells.push("");
    cells[col - 1] = value;
  }
  return out;
}

/** The colours are fills, in cells that need not hold a value. */
function withColours(book: Book, table: Cell[][]): Cell[][] {
  const tab = book.sideTab(CATEGORIES_TITLE);
  if (tab === undefined) return table;
  return table.map((cells, i) => {
    if (i === 0) return cells;
    const cell = book.grid(tab).cell(i + 1, COLOUR_COLUMN);
    const next = [...cells];
    while (next.length < COLOUR_COLUMN) next.push("");
    next[COLOUR_COLUMN - 1] =
      cell === undefined ? "" : (book.styles.fill(styleOf(cell)) ?? "");
    return next;
  });
}

/** Cells that are never written over: they hold a formula, are filled by one, or show a picture. */
function formulaCells(book: Book): Set<string> {
  const found = new Set<string>();
  for (const { row, col, cell } of book.grid(book.main).cells()) {
    if (cell.attr("vm") !== undefined) found.add(`${row - 1}:${col - 1}`);
    const f = cell.first("f");
    if (f === undefined) continue;
    const box = f.attr("t") === "array" ? parseBox(f.attr("ref") ?? "") : null;
    const last = box === null ? col : Math.min(box.c2, col + 1000);
    for (let c = col; c <= last; c++) found.add(`${row - 1}:${c - 1}`);
  }
  return found;
}

export function readDocument(book: Book): TrackerDocument {
  const main = readTable(book, book.main);
  if (book.date1904) {
    const { columns } = mapHeader(main[0] ?? []);
    for (const name of DATE_COLUMNS) {
      const col = columns[name];
      if (col === undefined) continue;
      for (const row of main.slice(1))
        if (typeof row[col] === "number") row[col] += DAYS_1904;
    }
  }
  const grid = book.grid(book.main);
  const typed = new Map<string, string>();
  for (const key of typedCells(main).keys()) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const value = main[r]?.[c];
    const cell = grid.cell(r + 1, c + 1);
    typed.set(
      key,
      typeof value === "number"
        ? formatNumber(
            value,
            book.styles.numberFormat(cell ? styleOf(cell) : 0),
            book.date1904,
          )
        : String(value).toUpperCase(),
    );
  }
  const side = (tab: SideTab): Cell[][] =>
    readTable(book, book.sideTab(SIDE_TITLES[tab]));
  return {
    tables: {
      main,
      statuses: side("statuses"),
      settings: side("settings"),
      categories: withColours(book, side("categories")),
    },
    rules: [], // compared in the file itself, see rules.ts
    formulas: formulaCells(book),
    typed,
    twins: true,
  };
}
