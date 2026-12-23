/**
 * Writes a table into a worksheet's sheetData. Rows keep their source
 * elements (renumbered when they moved); only cells whose value changed are
 * rewritten; formulas on moved rows get their references shifted. Untouched
 * elements are not modified, so they serialise byte for byte.
 */
import { toLocalDate } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { isBlank, sameCell, setCellContent, cellPosition } from "./cell-values";
import { address, UnsafeRows } from "./refs";
import type { StyleSheet } from "./styles";
import {
  appendChild,
  attr,
  childElement,
  elementChildren,
  newElement,
  newText,
  removeChild,
  setAttr,
  setChildren,
  textOf,
  type XmlElement,
} from "./xml";

export interface RowsPlan {
  /** The table as read. */
  base: readonly (readonly Cell[])[];
  /** The table to write. */
  next: readonly (readonly Cell[])[];
  /** For each row of `next`: the index of its row in `base`, or null for a new row. */
  origin: readonly (number | null)[];
  /** Columns (0-based) that hold dates: a LocalDate string is written as a date. */
  dateCols?: ReadonlySet<number>;
  /** A column whose value is a colour (`#RRGGBB`): written as the cell's fill, never as text. */
  fillCol?: number;
  /** Cells created in row 1 take the header style. */
  headerRow?: boolean;
  /** Formula text of the rows that moved: returns the text with its references shifted. */
  shiftFormula?: (text: string) => string;
}

function rowNumberOf(el: XmlElement, fallback: number): number {
  return Number(attr(el, "r") ?? fallback);
}

function findCell(row: XmlElement, col: number): XmlElement | undefined {
  return elementChildren(row, "c").find((c) => cellPosition(c)?.col === col);
}

/** One past the last column of the cells a row element holds in the file (0 for no row). */
function cellsWidth(row: XmlElement | undefined): number {
  if (row === undefined) return 0;
  return elementChildren(row, "c").reduce(
    (w, c) => Math.max(w, (cellPosition(c)?.col ?? -1) + 1),
    0,
  );
}

/** Puts the row's cells in column order; other children keep their place after them. */
function sortCells(row: XmlElement): void {
  const cells = elementChildren(row, "c");
  const others = row.children.filter(
    (c) => !(c.kind === "el" && c.name === "c"),
  );
  const col = (c: XmlElement): number => cellPosition(c)?.col ?? 0;
  cells.sort((a, b) => col(a) - col(b));
  setChildren(row, [...cells, ...others]);
}

/** Shifts the references of a cell's formula; an array formula cannot be kept on a moved row. */
function shiftCellFormula(
  cell: XmlElement,
  shift: (t: string) => string,
): void {
  const f = childElement(cell, "f");
  if (f === undefined) return;
  const kind = attr(f, "t");
  if (kind === "array" || kind === "dataTable")
    throw new UnsafeRows("an array formula");
  const text = textOf(f);
  if (text === "") return;
  const next = shift(text);
  if (next !== text) setChildren(f, [newText(next)]);
}

/** Writes `plan.next` into `sheetData`, reusing the row and cell elements of `plan.base`. */
export function rewriteRows(
  sheetData: XmlElement,
  plan: RowsPlan,
  styles: StyleSheet,
): void {
  const rowEls = elementChildren(sheetData, "row");
  const byNumber = new Map<number, XmlElement>();
  rowEls.forEach((el, k) => byNumber.set(rowNumberOf(el, k + 1), el));
  const used = new Set<number>();
  const out: XmlElement[] = [];
  const dateCols = plan.dateCols ?? new Set<number>();
  const claimed = new Set(
    plan.origin.flatMap((o) => (o === null ? [] : [o + 1])),
  );
  plan.next.forEach((nextVals, i) => {
    const o = plan.origin[i] ?? null;
    const rowNum = i + 1;
    const baseVals: readonly Cell[] = o === null ? [] : (plan.base[o] ?? []);
    let row = o === null ? undefined : byNumber.get(o + 1);
    if (o !== null) used.add(o + 1);
    // A new row takes the number of an existing row element no row of the table uses: that element is replaced.
    if (o === null && !claimed.has(rowNum)) used.add(rowNum);
    const fresh = row === undefined;
    const ensureRow = (): XmlElement => {
      row ??= newElement("row", { r: String(rowNum) });
      return row;
    };
    const newCells: XmlElement[] = [];
    const removed: XmlElement[] = [];
    // Every cell of the row is renumbered, blank or not: a styled blank cell is kept by the file's own XML.
    const width = Math.max(nextVals.length, baseVals.length, cellsWidth(row));
    for (let c = 0; c < width; c++) {
      const nv = nextVals[c];
      const bv = baseVals[c];
      const changed = !sameCell(nv, bv);
      const existing = row === undefined ? undefined : findCell(row, c);
      if (!changed && existing === undefined) continue;
      if (!changed && existing !== undefined) {
        // Unchanged value: only the address moves, and a formula's references when its row moved.
        setAttr(existing, "r", address(c, rowNum));
        if (plan.shiftFormula !== undefined)
          shiftCellFormula(existing, plan.shiftFormula);
        continue;
      }
      const cell = existing ?? newElement("c", { r: address(c, rowNum) });
      if (existing === undefined) newCells.push(cell);
      else setAttr(cell, "r", address(c, rowNum));
      // The header row is text even in the colour column: its "Color" is a header, not a colour.
      if (c === plan.fillCol && !(plan.headerRow === true && rowNum === 1)) {
        ensureRow();
        const hex = isBlank(nv) ? undefined : String(nv);
        const base = Number(attr(cell, "s") ?? 0);
        setAttr(cell, "s", String(styles.fillStyle(base, hex)));
        continue;
      }
      const date = dateCols.has(c);
      const isDay =
        date && typeof nv === "string" && toLocalDate(nv) !== undefined;
      setCellContent(cell, nv, date);
      let style =
        attr(cell, "s") === undefined ? undefined : Number(attr(cell, "s"));
      if (isDay && (style === undefined || !styles.isDateStyle(style)))
        style = styles.dateStyle(style ?? 0);
      if (plan.headerRow === true && rowNum === 1 && style === undefined)
        style = styles.headerStyle();
      if (style !== undefined) setAttr(cell, "s", String(style));
      if (isBlank(nv) && attr(cell, "s") === undefined) {
        if (existing === undefined) newCells.pop();
        else removed.push(cell);
        continue;
      }
      ensureRow();
    }
    for (const cell of removed) if (row !== undefined) removeChild(row, cell);
    if (row === undefined) return;
    for (const cell of newCells) appendChild(row, cell);
    if (newCells.length > 0) sortCells(row);
    setAttr(row, "r", String(rowNum));
    // A row we only created to hold nothing is not written.
    if (fresh && elementChildren(row, "c").length === 0) return;
    out.push(row);
  });
  for (const [num, el] of byNumber) if (!used.has(num)) out.push(el);
  const ordered = out
    .map((el, k) => ({ el, n: rowNumberOf(el, k + 1), k }))
    .sort((a, b) => a.n - b.n || a.k - b.k)
    .map((x) => x.el);
  const same =
    ordered.length === rowEls.length &&
    ordered.every((el, i) => el === rowEls[i]);
  if (!same) setChildren(sheetData, ordered);
}
