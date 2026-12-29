/** One worksheet: rows are 1-based, columns 0-based (excel LLD §2). */
import { fileProblem } from "@/errors";
import type { Cell } from "@/tracker/parse";
import { columnIndex, columnLetters, MAX_ROW } from "./formula-tokens";
import { ensureChild, type Parts } from "./parts";
import { formatRange, parseRange, shiftFormula } from "./refs";
import { decodeEscapes, richText, type Strings } from "./strings";
import type { StyleChange, Styles } from "./styles";
import {
  attr,
  child,
  childrenOf,
  localName,
  make,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

/** The children of CT_Worksheet, in the order the schema wants them. */
const ORDER = (
  "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr " +
  "sheetProtection protectedRanges scenarios autoFilter sortState " +
  "dataConsolidate customSheetViews mergeCells phoneticPr " +
  "conditionalFormatting dataValidations hyperlinks printOptions " +
  "pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties " +
  "cellWatches ignoredErrors smartTags drawing legacyDrawing " +
  "legacyDrawingHF drawingHF picture oleObjects controls webPublishItems " +
  "tableParts extLst"
).split(" ");

const DAY = 86_400_000;

const rowOf = (row: XmlElement) => Number(attr(row, "r"));

/** What else a row may hold (`extLst`) sorts after its cells. */
function columnOf(cell: XmlElement): number {
  if (localName(cell) !== "c") return Infinity;
  return columnIndex(/^[A-Za-z]+/.exec(attr(cell, "r") ?? "")?.[0] ?? "A");
}

/** `r` goes first, as every program writes it. */
function place(el: XmlElement, r: string): void {
  if (attr(el, "r") === undefined) el.attrs.unshift(["r", r]);
  else setAttr(el, "r", r);
}

/**
 * Where the element numbered `wanted` is among `list`, which is in ascending
 * order; `found` says whether it is there or where it would go.
 */
function search(
  list: XmlElement["children"],
  wanted: number,
  numberOf: (el: XmlElement) => number,
): { at: number; found: boolean } {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const n = numberOf(list[middle] as XmlElement);
    if (n === wanted) return { at: middle, found: true };
    if (n < wanted) low = middle + 1;
    else high = middle;
  }
  return { at: low, found: false };
}

/**
 * Gives every row and cell its `r` and drops the spacing between them, so that
 * the children of `sheetData` and of a row are elements only, in order.
 */
function normalise(data: XmlElement): void {
  let row = 0;
  data.children = childrenOf(data);
  for (const el of data.children as XmlElement[]) {
    const n = Number(attr(el, "r") ?? row + 1);
    if (!(n > row)) throw fileProblem("unreadable");
    row = n;
    place(el, String(row));
    let col = -1;
    el.children = childrenOf(el);
    for (const cell of el.children as XmlElement[]) {
      if (localName(cell) === "c") {
        const next = attr(cell, "r") === undefined ? col + 1 : columnOf(cell);
        if (next <= col) throw fileProblem("unreadable");
        col = next;
        place(cell, `${columnLetters(col)}${row}`);
      }
    }
  }
}

const cellsOf = (row: XmlElement) => childrenOf(row, "c");

export class Sheet {
  readonly title: string;
  readonly path: string;
  private readonly parts: Parts;
  private readonly strings: Strings;
  private readonly styles: Styles;
  private ready = false;

  constructor(
    title: string,
    path: string,
    book: { parts: Parts; strings: Strings; styles: Styles },
  ) {
    this.title = title;
    this.path = path;
    this.parts = book.parts;
    this.strings = book.strings;
    this.styles = book.styles;
  }

  /** The sheet's XML; does not mark the part changed. */
  peek(): XmlElement {
    const { root } = this.parts.xml(this.path);
    if (!this.ready) {
      const data = child(root, "sheetData");
      if (data) normalise(data);
      this.ready = true;
    }
    return root;
  }

  /** The sheet's XML, marking the part changed. */
  root(): XmlElement {
    this.peek();
    return this.parts.change(this.path).root;
  }

  section(name: string): XmlElement {
    return ensureChild(this.root(), name, ORDER);
  }

  private rows(): XmlElement[] {
    const data = child(this.peek(), "sheetData");
    return (data?.children ?? []) as XmlElement[];
  }

  rowElements(): Map<number, XmlElement> {
    return new Map(this.rows().map((row) => [rowOf(row), row]));
  }

  private findRow(row: number): XmlElement | undefined {
    const rows = this.rows();
    const { at, found } = search(rows, row, rowOf);
    return found ? rows[at] : undefined;
  }

  private findCell(row: number, col: number): XmlElement | undefined {
    const el = this.findRow(row);
    if (!el) return undefined;
    const { at, found } = search(el.children, col, columnOf);
    return found ? (el.children[at] as XmlElement) : undefined;
  }

  private read(cell: XmlElement): Cell {
    const type = attr(cell, "t") ?? "n";
    if (type === "inlineStr") {
      const is = child(cell, "is");
      return is ? richText(is) : null;
    }
    const v = child(cell, "v");
    if (!v) return null;
    const text = textOf(v);
    if (type === "s") {
      const found = this.strings.get(Number(text));
      if (found === undefined) throw fileProblem("unreadable");
      return found;
    }
    if (type === "str") return decodeEscapes(text);
    if (type === "e") return text;
    if (type === "b") return text === "1" || text === "true";
    if (text.trim() === "") return null;
    // An ISO date, which "strict" files may use, becomes its serial number.
    if (type === "d")
      return (
        (Date.parse(`${text.replace(/Z$/, "")}Z`) - Date.UTC(1899, 11, 30)) /
        DAY
      );
    return Number(text);
  }

  values(): Cell[][] {
    const out: Cell[][] = [];
    for (const row of this.rows()) {
      const line: Cell[] = [];
      for (const cell of cellsOf(row)) {
        const value = this.read(cell);
        if (value === null) continue;
        const col = columnOf(cell);
        while (line.length < col) line.push(null);
        line[col] = value;
      }
      if (line.length === 0) continue;
      while (out.length < rowOf(row) - 1) out.push([]);
      out[rowOf(row) - 1] = line;
    }
    return out;
  }

  formulaCells(): Set<string> {
    const out = new Set<string>();
    for (const row of this.rows()) {
      for (const cell of cellsOf(row)) {
        const f = child(cell, "f");
        if (!f) continue;
        out.add(`${rowOf(row) - 1}:${columnOf(cell)}`);
        // An array formula or a data table fills cells that hold no `f`.
        const type = attr(f, "t");
        if (type !== "array" && type !== "dataTable") continue;
        const range = parseRange(attr(f, "ref") ?? "");
        if (!range) continue;
        for (let r = range.top; r <= range.bottom; r++)
          for (let c = range.left; c <= range.right; c++)
            out.add(`${r - 1}:${c}`);
      }
    }
    return out;
  }

  /** The style of a cell that does not exist yet: its row's, else its column's. */
  private inherited(row: number, col: number): number {
    const el = this.findRow(row);
    const custom = el && attr(el, "customFormat");
    if (el && (custom === "1" || custom === "true"))
      return Number(attr(el, "s") ?? 0);
    const cols = child(this.peek(), "cols");
    const found = (cols ? childrenOf(cols, "col") : []).find(
      (c) =>
        Number(attr(c, "min")) <= col + 1 && Number(attr(c, "max")) >= col + 1,
    );
    return Number((found && attr(found, "style")) ?? 0);
  }

  private styleOf(row: number, col: number): number {
    const cell = this.findCell(row, col);
    return cell ? Number(attr(cell, "s") ?? 0) : this.inherited(row, col);
  }

  formatOf(row: number, col: number): string {
    return this.styles.formatCode(this.styleOf(row, col));
  }

  fillOf(row: number, col: number): string | null {
    return this.styles.fill(this.styleOf(row, col));
  }

  private grow(row: number, col: number): void {
    const dimension = child(this.peek(), "dimension");
    const range = dimension && parseRange(attr(dimension, "ref") ?? "");
    if (!dimension || !range) return;
    setAttr(
      dimension,
      "ref",
      formatRange({
        top: Math.min(range.top, row),
        left: Math.min(range.left, col),
        bottom: Math.max(range.bottom, row),
        right: Math.max(range.right, col),
      }),
    );
  }

  /** The row and cell to write into, created with the style they would show. */
  private ensureCell(row: number, col: number): XmlElement {
    const style = this.styleOf(row, col);
    const data = this.section("sheetData");
    const rows = data.children as XmlElement[];
    const line = search(rows, row, rowOf);
    if (!line.found)
      rows.splice(line.at, 0, make(data, "row", { r: String(row) }));
    const el = rows[line.at] as XmlElement;
    setAttr(el, "spans", null);
    const { at, found } = search(el.children, col, columnOf);
    if (!found) {
      const cell = make(el, "c", { r: `${columnLetters(col)}${row}` });
      if (style) setAttr(cell, "s", String(style));
      el.children.splice(at, 0, cell);
    }
    this.grow(row, col);
    return el.children[at] as XmlElement;
  }

  /** Writes out the cells that share the formula of `master`, which is going. */
  private unshare(master: XmlElement): void {
    const f = child(master, "f");
    if (!f || attr(f, "t") !== "shared" || attr(f, "ref") === undefined) return;
    const si = attr(f, "si");
    const text = textOf(f);
    const home = parseRange(attr(master, "r") ?? "");
    for (const row of this.rows()) {
      for (const cell of cellsOf(row)) {
        const other = child(cell, "f");
        if (cell === master || !other || !home) continue;
        if (attr(other, "t") !== "shared" || attr(other, "si") !== si) continue;
        const down = rowOf(row) - home.top;
        const right = columnOf(cell) - home.left;
        for (const name of ["t", "si", "ref"]) setAttr(other, name, null);
        setText(other, shiftFormula(text, down, right));
      }
    }
  }

  /** null (and "") clears the value and the formula, keeping the style. */
  set(
    row: number,
    col: number,
    value: Cell,
    style?: { numberFormat?: string },
  ): void {
    if (typeof value === "number" && !Number.isFinite(value))
      throw new RangeError("A cell cannot hold this number.");
    const empty = value === null || value === "";
    if (empty && !style && !this.findCell(row, col)) return;
    // First, as it may refuse the text: nothing is changed then.
    const index =
      typeof value === "string" && !empty ? this.strings.add(value) : null;
    const cell = this.ensureCell(row, col);
    this.unshare(cell);
    if (attr(cell, "t") === "s" && child(cell, "v")) this.strings.release();
    cell.children = childrenOf(cell).filter(
      (n) => !["f", "v", "is"].includes(localName(n)),
    );
    // `cm` and `vm` describe the value that goes.
    for (const name of ["t", "cm", "vm"]) setAttr(cell, name, null);
    if (!empty) {
      const v = make(cell, "v");
      if (index !== null) {
        setAttr(cell, "t", "s");
        setText(v, String(index));
      } else if (typeof value === "boolean") {
        setAttr(cell, "t", "b");
        setText(v, value ? "1" : "0");
      } else setText(v, String(value));
      // Before an extLst.
      cell.children.unshift(v);
    }
    if (style?.numberFormat !== undefined)
      this.setStyle(row, col, { numberFormat: style.numberFormat });
  }

  setStyle(row: number, col: number, change: StyleChange): void {
    const before = this.styleOf(row, col);
    const after = this.styles.derive(before, change);
    if (after === before) return;
    setAttr(this.ensureCell(row, col), "s", String(after));
  }

  /**
   * Makes room at `at`: the rows from there move one down. The new row is
   * styled as row `stylesFrom`, numbered as before the call. Formulas and other
   * references are not touched (moves.ts).
   */
  insertRow(at: number, stylesFrom: number): void {
    const data = this.section("sheetData");
    const source = this.findRow(stylesFrom);
    const fresh = make(data, "row", { r: String(at) });
    if (source) {
      for (const name of ["s", "customFormat", "ht", "customHeight"]) {
        const value = attr(source, name);
        if (value !== undefined) setAttr(fresh, name, value);
      }
      for (const cell of cellsOf(source)) {
        const style = attr(cell, "s");
        if (style === undefined) continue;
        const r = `${columnLetters(columnOf(cell))}${at}`;
        fresh.children.push(make(fresh, "c", { r, s: style }));
      }
    }
    const rows = data.children as XmlElement[];
    const start = search(rows, at, rowOf).at;
    let last = at;
    for (const row of rows.slice(start)) {
      const n = rowOf(row) + 1;
      last = n;
      setAttr(row, "r", String(n));
      setAttr(row, "spans", null);
      for (const cell of cellsOf(row))
        setAttr(cell, "r", `${columnLetters(columnOf(cell))}${n}`);
    }
    // A formatted last row of the grid has nowhere to go.
    if (last > MAX_ROW) rows.pop();
    rows.splice(start, 0, fresh);
    const dimension = child(this.peek(), "dimension");
    const range = dimension && parseRange(attr(dimension, "ref") ?? "");
    if (range)
      this.grow(Math.min(MAX_ROW, Math.max(at, range.bottom + 1)), range.left);
  }
}
