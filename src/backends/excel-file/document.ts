// A workbook as the document the shared operations work on, and their results
// as changes to the workbook (excel HLD §5.1).
import type { CellEdit } from "../ops/table-ops";
import { typedCells } from "../ops/formula-cells";
import {
  findTitle,
  pickMain,
  SETTINGS_TITLE,
  STATUSES_TITLE,
  type SideTab,
} from "../ops/tabs";
import { address } from "../ooxml/a1";
import { shownText } from "../ooxml/number-format";
import { moveReferences } from "../ooxml/references";
import type { RowMap } from "../ooxml/row-map";
import type { CellValue, Sheet } from "../ooxml/sheet";
import { insertChild, removeChild, tidyList } from "../ooxml/sheet-parts";
import type { Workbook } from "../ooxml/workbook";
import { attr, child, element, elements, prefixOf, relId } from "../ooxml/xml";
import { applyFormat } from "./tracker-format";
import type { TrackerState, WorkbookChange } from "./types";
import { CATEGORIES_TITLE, normalizeHex } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { localDateToSerial, toLocalDate } from "@/tracker/dates";
import type { Cell, TrackerTables } from "@/tracker/parse";

export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  categories: CATEGORIES_TITLE,
  settings: SETTINGS_TITLE,
};
const SIDE_TABS = Object.keys(SIDE_TITLES) as SideTab[];
/** The Color column of the Categories tab, which counts by its fill. */
const COLOR_COLUMN = 1;

export const isBlankCell = (c: Cell | undefined): boolean =>
  String(c ?? "").trim() === "";

function tableOf(sheet: Sheet): Cell[][] {
  const out: Cell[][] = [];
  for (const row of sheet.rowNumbers()) {
    const cells = [...sheet.cells(row).keys()];
    const values: Cell[] = [];
    for (const col of cells) {
      const value = sheet.value(row, col);
      if (value === null) continue;
      while (values.length < col) values.push("");
      values[col] = value;
    }
    if (values.length === 0) continue;
    while (out.length < row - 1) out.push([]);
    out[row - 1] = values;
  }
  return out;
}

/** The last row with a value, the rule of `sortOrder`; at least the header. */
function lastJobRow(table: Cell[][]): number {
  let n = table.length;
  while (n > 1 && (table[n - 1] as Cell[]).every(isBlankCell)) n--;
  return Math.max(1, n);
}

/** Rows the sort would not see are still rows of the table. */
function categoriesOf(wb: Workbook, sheet: Sheet): Cell[][] {
  const table = tableOf(sheet);
  for (let i = 1; i < table.length; i++) {
    const row = table[i] as Cell[];
    const color = wb.styles().fill(sheet.style(i + 1, COLOR_COLUMN));
    if (row.length === 0 && color === null) continue;
    while (row.length < COLOR_COLUMN) row.push("");
    row[COLOR_COLUMN] = color ?? "";
  }
  return table;
}

export function tabNames(wb: Workbook): {
  main: string;
  tabs: Partial<Record<SideTab, string>>;
} {
  const titles = wb.tabs.map((t) => t.name);
  const main = pickMain(titles) as string;
  const rest = titles.filter((t) => t !== main);
  const tabs: Partial<Record<SideTab, string>> = {};
  for (const side of SIDE_TABS) {
    const found = findTitle(rest, SIDE_TITLES[side]);
    if (found !== undefined) tabs[side] = found;
  }
  return { main, tabs };
}

export function readDocument(wb: Workbook): TrackerState {
  const { main, tabs } = tabNames(wb);
  const sheet = wb.sheet(main);
  const table = tableOf(sheet);
  const side = (name: SideTab): Cell[][] => {
    const tab = tabs[name];
    if (tab === undefined) return [];
    return name === "categories"
      ? categoriesOf(wb, wb.sheet(tab))
      : tableOf(wb.sheet(tab));
  };
  const formulas = new Set<string>();
  for (const row of sheet.rowNumbers())
    for (const col of sheet.cells(row).keys())
      if (sheet.formulaElement(row, col)) formulas.add(`${row - 1}:${col}`);
  const typed = typedCells(table);
  for (const key of typed.keys()) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    const value = table[r]?.[c] as number | boolean;
    const format = wb.styles().numberFormat(sheet.style(r + 1, c));
    typed.set(key, shownText(value, format));
  }
  return {
    doc: {
      tables: {
        main: table,
        statuses: side("statuses"),
        settings: side("settings"),
        categories: side("categories"),
      },
      rules: [],
      formulas,
      typed,
    },
    main,
    tabs,
    last: lastJobRow(table),
  };
}

/** The row map of an insert, a sort or both; null when no row moves. */
export function rowMapOf(
  last: number,
  inserted: boolean,
  order: number[] | null | undefined,
): RowMap | null {
  if (!inserted && !order) return null;
  // The operation puts the new row first: row 2, before the old ones.
  const rows = last - 1 + (inserted ? 1 : 0);
  const sorted = order ?? Array.from({ length: rows }, (_, i) => i);
  return {
    last,
    order: sorted.map((i) => (inserted ? (i === 0 ? null : i + 1) : i + 2)),
  };
}

/** The style `<cols>` gives a column. */
function columnStyle(sheet: Sheet, col: number): number {
  const cols = child(sheet.root, "cols");
  const found =
    cols &&
    elements(cols, "col").find(
      (c) =>
        Number(attr(c, "min")) <= col + 1 && col + 1 <= Number(attr(c, "max")),
    );
  return Number((found && attr(found, "style")) ?? 0);
}

/**
 * The link of a Link cell follows its text: to the new address, or away when
 * the cell is emptied. A link to anything else stays.
 */
function relink(
  wb: Workbook,
  main: string,
  row: number,
  col: number,
  value: string,
): void {
  const sheet = wb.sheet(main);
  const list = child(sheet.root, "hyperlinks");
  const ref = address(row, col);
  const link = list && elements(list).find((h) => attr(h, "ref") === ref);
  if (!list || !link) return;
  const part = (wb.tab(main) as { part: string }).part;
  const id = relId(link);
  const rel = wb.pkg.relationships(part).find((r) => r.id === id);
  if (!rel?.external || rel.target !== String(sheet.value(row, col) ?? ""))
    return;
  if (value === "") {
    removeChild(list, link);
    tidyList(sheet.root, list);
  } else {
    const next = wb.pkg.addRelationship(part, "hyperlink", value, true);
    link.open = link.open.replace(
      /(\s[\w.-]+:id\s*=\s*)"[^"]*"/,
      `$1"${next}"`,
    );
  }
  // A link that was split shares its relationship.
  const used = elements(list).some((h) => relId(h) === id);
  if (!used) wb.pkg.removeRelationship(part, id as string);
  sheet.touch();
}

/** Writes a date as a number, in a format that shows it as a date. */
function writeDate(
  wb: Workbook,
  sheet: Sheet,
  row: number,
  col: number,
  value: string,
  base: number,
): void {
  const day = toLocalDate(value);
  if (day === undefined) sheet.setCell(row, col, value);
  else
    sheet.setCell(
      row,
      col,
      localDateToSerial(day),
      wb.styles().dateStyle(base),
    );
}

function writeEdit(wb: Workbook, main: string, edit: CellEdit): void {
  const sheet = wb.sheet(main);
  const row = edit.rowIndex + 1;
  const col = edit.columnIndex;
  if (edit.isDate && edit.value !== "") {
    writeDate(wb, sheet, row, col, edit.value, sheet.style(row, col));
    return;
  }
  const link = mapHeader(headerOf(sheet)).columns.Link;
  if (col === link) relink(wb, main, row, col, edit.value);
  sheet.setCell(row, col, edit.value === "" ? null : edit.value);
}

function headerOf(sheet: Sheet): Cell[] {
  const width = Math.max(-1, ...sheet.cells(1).keys()) + 1;
  return Array.from({ length: width }, (_, col) => sheet.value(1, col));
}

/** Freezes row 1 of a new tab. */
export function freezeHeader(sheet: Sheet): void {
  const root = sheet.root;
  if (child(root, "sheetViews")) return;
  const p = prefixOf(root.name);
  const pane = element(`${p}pane`, {
    ySplit: 1,
    topLeftCell: "A2",
    activePane: "bottomLeft",
    state: "frozen",
  });
  const view = element(`${p}sheetView`, { workbookViewId: 0 }, [pane]);
  insertChild(root, element(`${p}sheetViews`, {}, [view]));
  sheet.touch();
}

/** Writes the cells of `next` that differ from `old`. */
function writeDifference(
  wb: Workbook,
  sheet: Sheet,
  old: Cell[][],
  next: Cell[][],
  colors: boolean,
): void {
  const rows = Math.max(old.length, next.length);
  for (let r = 0; r < rows; r++) {
    const before = old[r] ?? [];
    const after = next[r] ?? [];
    for (let c = 0; c < Math.max(before.length, after.length); c++) {
      const value = after[c] ?? "";
      if (String(before[c] ?? "") === String(value)) continue;
      const hex =
        colors && r > 0 && c === COLOR_COLUMN
          ? normalizeHex(String(value))
          : null;
      if (hex !== null)
        sheet.setCell(r + 1, c, null, wb.styles().fillStyle(hex));
      else
        sheet.setCell(
          r + 1,
          c,
          value === "" ? null : (value as CellValue),
          r === 0 ? headerStyleFor(wb, sheet, c) : undefined,
        );
    }
  }
}

/** A new header cell looks like the one before it, else like a header of ours. */
function headerStyleFor(wb: Workbook, sheet: Sheet, col: number): number {
  const own = sheet.style(1, col);
  if (own !== 0) return own;
  for (let c = col - 1; c >= 0; c--)
    if (sheet.value(1, c) !== null) return sheet.style(1, c);
  return wb.styles().headerStyle();
}

function writeTables(
  wb: Workbook,
  state: TrackerState,
  tables: Partial<TrackerTables>,
): void {
  if (tables.main) {
    const sheet = wb.sheet(state.main);
    const header = [state.doc.tables.main[0] ?? []];
    writeDifference(wb, sheet, header, tables.main.slice(0, 1), false);
  }
  for (const side of SIDE_TABS) {
    const next = tables[side];
    if (!next) continue;
    let name = state.tabs[side];
    const added = name === undefined;
    if (name === undefined) {
      name = SIDE_TITLES[side];
      // A main tab of that name keeps it.
      if (wb.tab(name)) name = `${name} (2)`;
      freezeHeader(wb.addTab(name));
      state.tabs[side] = name;
    }
    const old = added ? [] : state.doc.tables[side];
    writeDifference(wb, wb.sheet(name), old, next, side === "categories");
  }
}

/** The change applied to a copy of the workbook. */
export function applyChange(
  wb: Workbook,
  change: WorkbookChange,
  read: TrackerState = readDocument(wb),
): Workbook {
  // Adding a tab notes it here, not in the state the caller keeps.
  const state = { ...read, tabs: { ...read.tabs } };
  const next = wb.copy();
  for (const edit of change.edits) writeEdit(next, state.main, edit);

  const map = rowMapOf(state.last, change.insert !== undefined, change.order);
  if (map) {
    const sheet = next.sheet(state.main);
    const { insert } = change;
    // The first job row's formats, else the columns'.
    const styles = insert?.cells.map((_, col) =>
      state.last >= 2 ? sheet.style(2, col) : columnStyle(sheet, col),
    );
    moveReferences(next, state.main, map);
    sheet.applyRowMap(map);
    if (insert && styles) {
      const row = map.order.indexOf(null) + 2;
      for (const [col, value] of insert.cells.entries()) {
        const style = styles[col] as number;
        if (insert.dates.includes(col) && !isBlankCell(value))
          writeDate(next, sheet, row, col, String(value), style);
        else
          sheet.setCell(
            row,
            col,
            isBlankCell(value) ? null : (value as CellValue),
            style,
          );
      }
    }
  }
  if (change.tables) writeTables(next, state, change.tables);
  if (change.format) applyFormat(next, state.main, state.tabs, change.format);
  return next;
}
