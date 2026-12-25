// The cells of one worksheet, by row and column (1-based). Everything else in the sheet stays in the tree untouched.
import type { Cell } from "@/tracker/parse";
import { cellName, MAX_ROW, parseCell } from "./a1";
import { shiftFormula } from "./formula-refs";
import { richText } from "./shared-strings";
import {
  attr,
  child,
  isElement,
  localName,
  make,
  setAttr,
  textOf,
  XmlError,
  type XmlElement,
} from "./xml";
import { ensureChild, WORKSHEET_ORDER } from "./xml-order";
import type { Workbook } from "./workbook";

interface Row {
  el: XmlElement;
  cells: Map<number, XmlElement>;
}

export interface FormulaCell {
  row: number;
  col: number;
  /** The `f` element. */
  el: XmlElement;
  /** The formula as this cell reads it, shared formulas included; "" for a part of an array. */
  text: string;
}

const DAY_MS = 86_400_000;

/** A `t="d"` value (ISO date) as a 1900 serial. */
function isoSerial(iso: string): number | string {
  const ms = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
  const day = Date.parse(iso.slice(0, 10));
  const at = Number.isNaN(ms) ? day : ms;
  return Number.isNaN(at) ? iso : (at - Date.UTC(1899, 11, 30)) / DAY_MS;
}

/** A yes in an attribute; both ways of writing it are in use. */
const isOn = (value: string | undefined): boolean =>
  value === "1" || value === "true";

export class Sheet {
  readonly root: XmlElement;
  private readonly data: XmlElement;
  private rows = new Map<number, Row>();

  constructor(
    private readonly book: Workbook,
    readonly name: string,
    readonly part: string,
  ) {
    const doc = book.pkg.xml(part);
    if (doc === undefined) throw new Error(`No worksheet ${part}`);
    this.root = doc.root;
    this.data = ensureChild(this.root, "sheetData", WORKSHEET_ORDER);
    this.index();
  }

  /** Row and cell numbers are optional in the file; they are filled in here. */
  private index(): void {
    this.rows = new Map();
    let r = 0;
    for (const el of this.data.children) {
      if (!isElement(el) || localName(el.name) !== "row") continue;
      const at = Number(attr(el, "r") ?? r + 1);
      if (!(at >= 1 && at <= MAX_ROW) || this.rows.has(at))
        throw new XmlError(`Row ${at} is off the sheet or there twice`);
      r = at;
      setAttr(el, "r", String(r));
      const cells = new Map<number, XmlElement>();
      let c = 0;
      for (const cell of el.children) {
        if (!isElement(cell) || localName(cell.name) !== "c") continue;
        c = parseCell(attr(cell, "r") ?? "")?.col ?? c + 1;
        setAttr(cell, "r", cellName(r, c));
        cells.set(c, cell);
      }
      this.rows.set(r, { el, cells });
    }
  }

  touch(): void {
    this.book.pkg.touch(this.part);
  }

  private cell(row: number, col: number): XmlElement | undefined {
    return this.rows.get(row)?.cells.get(col);
  }

  value(row: number, col: number): Cell {
    const c = this.cell(row, col);
    if (c === undefined) return null;
    const type = attr(c, "t") ?? "n";
    if (type === "inlineStr") {
      const is = child(c, "is");
      return is ? richText(is) : null;
    }
    const v = child(c, "v");
    if (v === undefined) return null;
    const raw = textOf(v);
    if (type === "s") return this.book.strings.get(Number(raw));
    if (type === "b") return raw.trim() === "1";
    if (type === "d") return isoSerial(raw.trim());
    if (type === "n") {
      const n = Number(raw);
      return raw.trim() === "" ? null : Number.isNaN(n) ? raw : n;
    }
    return raw; // str: a formula's text, e: an error
  }

  hasFormula(row: number, col: number): boolean {
    const c = this.cell(row, col);
    return c !== undefined && child(c, "f") !== undefined;
  }

  hasCell(row: number, col: number): boolean {
    return this.cell(row, col) !== undefined;
  }

  /** Whether the cell shows or calculates something. */
  isFilled(row: number, col: number): boolean {
    return (
      this.hasFormula(row, col) || String(this.value(row, col) ?? "") !== ""
    );
  }

  /** The columns of a row that have a cell. */
  columnsOf(row: number): number[] {
    return [...(this.rows.get(row)?.cells.keys() ?? [])];
  }

  /** The style of a cell; of its row or column when the cell does not exist. */
  style(row: number, col: number): number {
    const own = this.cell(row, col);
    if (own !== undefined) return Number(attr(own, "s") ?? "0");
    const rowEl = this.rows.get(row)?.el;
    if (rowEl && isOn(attr(rowEl, "customFormat")))
      return Number(attr(rowEl, "s") ?? "0");
    const cols = child(this.root, "cols");
    for (const c of cols?.children.filter(isElement) ?? [])
      if (Number(attr(c, "min")) <= col && col <= Number(attr(c, "max")))
        return Number(attr(c, "style") ?? "0");
    return 0;
  }

  /** Numbers of the rows that hold a value or a formula, ascending. */
  filledRows(): number[] {
    return [...this.rows.keys()]
      .filter((r) => this.columnsOf(r).some((c) => this.isFilled(r, c)))
      .sort((a, b) => a - b);
  }

  /** The values of rows 1 to `last` (default: all), without trailing blanks. */
  table(last = this.filledRows().at(-1) ?? 0): Cell[][] {
    const out: Cell[][] = [];
    for (let r = 1; r <= last; r++) {
      const line: Cell[] = [];
      for (const c of this.rows.get(r)?.cells.keys() ?? []) {
        const v = this.value(r, c);
        if (v === null) continue;
        while (line.length < c - 1) line.push(null);
        line[c - 1] = v;
      }
      out.push(line);
    }
    return out;
  }

  private ensureRow(r: number): Row {
    const known = this.rows.get(r);
    if (known) return known;
    const el = make(this.data, "row", { r: String(r) });
    const row: Row = { el, cells: new Map() };
    const after = this.data.children.findIndex(
      (n) => isElement(n) && Number(attr(n, "r")) > r,
    );
    this.data.children.splice(
      after === -1 ? this.data.children.length : after,
      0,
      el,
    );
    this.rows.set(r, row);
    return row;
  }

  private ensureCell(r: number, c: number): XmlElement {
    const row = this.ensureRow(r);
    const known = row.cells.get(c);
    if (known) return known;
    const style = this.style(r, c);
    const el = make(this.data, "c", { r: cellName(r, c) });
    if (style !== 0) setAttr(el, "s", String(style));
    const after = row.el.children.findIndex(
      (n) => isElement(n) && (parseCell(attr(n, "r") ?? "")?.col ?? 0) > c,
    );
    row.el.children.splice(
      after === -1 ? row.el.children.length : after,
      0,
      el,
    );
    row.cells.set(c, el);
    setAttr(row.el, "spans", null); // an optional hint that is now too narrow
    return el;
  }

  /** Writes a value (null or "": empty); the cell's format stays unless `style` is given. */
  set(row: number, col: number, value: Cell, style?: number): void {
    const blank = value === null || value === "";
    if (blank && this.cell(row, col) === undefined && style === undefined)
      return;
    const el = this.ensureCell(row, col);
    if (style !== undefined)
      setAttr(el, "s", style === 0 ? null : String(style));
    for (const name of ["t", "cm", "vm", "ph"]) setAttr(el, name, null);
    // An automatic height was right for the old text; Excel works it out anew.
    const rowEl = this.ensureRow(row).el;
    if (!isOn(attr(rowEl, "customHeight"))) setAttr(rowEl, "ht", null);
    el.children = [];
    if (!blank) {
      let text = String(value);
      if (typeof value === "string") {
        setAttr(el, "t", "s");
        text = String(this.book.strings.add(value));
      } else if (typeof value === "boolean") {
        setAttr(el, "t", "b");
        text = value ? "1" : "0";
      }
      el.children.push(make(this.data, "v", {}, [{ text }]));
      this.growDimension(row, col);
    }
    this.touch();
  }

  setStyle(row: number, col: number, style: number): void {
    setAttr(this.ensureCell(row, col), "s", style === 0 ? null : String(style));
    this.touch();
  }

  /** Widths and formats of the first columns of a new sheet. */
  setColumns(columns: readonly { width: number; style?: number }[]): void {
    const cols = ensureChild(this.root, "cols", WORKSHEET_ORDER);
    cols.children = columns.map(({ width, style }, i) =>
      make(cols, "col", {
        min: String(i + 1),
        max: String(i + 1),
        width: String(width),
        ...(style ? { style: String(style) } : {}),
        customWidth: "1",
      }),
    );
    this.touch();
  }

  private growDimension(row: number, col: number): void {
    const el = child(this.root, "dimension");
    if (!el) return;
    const [from, to] = (attr(el, "ref") ?? "").split(":");
    const a = parseCell(from ?? "");
    const b = parseCell(to ?? from ?? "");
    if (!a || !b) return;
    const min = cellName(Math.min(a.row, row), Math.min(a.col, col));
    const max = cellName(Math.max(b.row, row), Math.max(b.col, col));
    setAttr(el, "ref", min === max ? min : `${min}:${max}`);
  }

  /** Every formula of the sheet, shared ones as each cell reads them. */
  formulas(): FormulaCell[] {
    const shared = new Map<string, FormulaCell>();
    const out: FormulaCell[] = [];
    for (const [row, { cells }] of [...this.rows].sort((a, b) => a[0] - b[0]))
      for (const [col, c] of cells) {
        const el = child(c, "f");
        if (!el) continue;
        let text = textOf(el);
        const si = attr(el, "t") === "shared" ? attr(el, "si") : undefined;
        if (si !== undefined) {
          const first = shared.get(si);
          if (text !== "") shared.set(si, { row, col, el, text });
          else if (first)
            text = shiftFormula(first.text, row - first.row, col - first.col);
        }
        out.push({ row, col, el, text });
      }
    return out;
  }

  /** Gives every cell of a shared formula its own copy, so that cells can move apart. */
  unshareFormulas(): void {
    for (const f of this.formulas()) {
      if (attr(f.el, "t") !== "shared") continue;
      for (const name of ["t", "si", "ref"]) setAttr(f.el, name, null);
      f.el.children = [{ text: f.text }];
      this.touch();
    }
  }

  /** Renumbers the rows; nothing may refer to them any more by their old numbers. */
  renumber(to: (row: number) => number): void {
    const moved = [...this.rows].map(([r, row]) => ({ at: to(r), row }));
    moved.sort((a, b) => a.at - b.at);
    for (const { at, row } of moved) {
      setAttr(row.el, "r", String(at));
      for (const [c, el] of row.cells) setAttr(el, "r", cellName(at, c));
    }
    this.data.children = moved.map((m) => m.row.el);
    this.rows = new Map(moved.map((m) => [m.at, m.row]));
    const last = moved.at(-1);
    if (last)
      for (const c of last.row.cells.keys()) this.growDimension(last.at, c);
    this.touch();
  }

  /** Removes a row that holds nothing but formats. */
  dropRow(r: number): void {
    const row = this.rows.get(r);
    if (!row) return;
    this.data.children = this.data.children.filter((n) => n !== row.el);
    this.rows.delete(r);
    this.touch();
  }
}
