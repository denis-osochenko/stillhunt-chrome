// The rows and cells of one tab (excel LLD §4.3). Rows that are not changed are
// written back as they were; a copy shares them until it changes one.
import { address, areaText, columnNumber, parseArea } from "./a1";
import { shiftFormula } from "./formula";
import { mapRow, type RowMap } from "./row-map";
import { opened } from "./sheet-parts";
import { richText } from "./strings";
import type { Styles } from "./styles";
import {
  attr,
  child,
  clone,
  decodeX,
  element,
  elements,
  encodeX,
  escapeText,
  localName,
  parseXml,
  prefixOf,
  serialize,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

/** A cell's value; dates are serial numbers. */
export type CellValue = string | number | boolean | null;

export interface SheetContext {
  strings: readonly string[];
  styles: Styles;
  date1904: boolean;
}

/** Days between the 1900 and the 1904 date systems. */
export const EPOCH_1904 = 1462;

const columnOf = (ref: string): number =>
  columnNumber(/^[A-Za-z]+/.exec(ref)?.[0] ?? "A");

export class Sheet {
  readonly head: string;
  /** The worksheet element; its rows are kept apart, in `rows`. */
  readonly root: XmlElement;
  private readonly data: XmlElement;
  private rows: Map<number, XmlElement>;
  private owned = new Set<XmlElement>();
  private cache = new WeakMap<XmlElement, Map<number, XmlElement>>();
  private readonly context: SheetContext;
  dirty = false;

  private constructor(
    head: string,
    root: XmlElement,
    rows: Map<number, XmlElement>,
    context: SheetContext,
  ) {
    this.head = head;
    this.root = root;
    this.data = child(root, "sheetData") as XmlElement;
    this.rows = rows;
    this.context = context;
  }

  static parse(xml: string, context: SheetContext): Sheet {
    const { head, root } = parseXml(xml);
    let data = child(root, "sheetData");
    if (!data) {
      data = element(`${prefixOf(root.name)}sheetData`);
      opened(root).children.unshift(data);
    }
    const rows = new Map<number, XmlElement>();
    let at = 0;
    for (const row of elements(data, "row")) {
      at = Number(attr(row, "r") ?? at + 1);
      rows.set(at, row);
    }
    data.children = [];
    return new Sheet(head, root, rows, context);
  }

  /** A copy for one change: the rows are shared, everything else is its own. */
  copy(context: SheetContext): Sheet {
    const root: XmlElement = {
      ...this.root,
      children: this.root.children.map((c) =>
        typeof c === "string"
          ? c
          : c === this.data
            ? { ...c, children: [] }
            : clone(c),
      ),
    };
    return new Sheet(this.head, root, new Map(this.rows), context);
  }

  touch(): void {
    this.dirty = true;
  }

  private get prefix(): string {
    return prefixOf(this.data.name);
  }

  rowNumbers(): number[] {
    return [...this.rows.keys()].sort((a, b) => a - b);
  }

  rowElement(row: number): XmlElement | undefined {
    return this.rows.get(row);
  }

  /** The row's `<c>` elements by 0-based column. */
  cells(row: number): ReadonlyMap<number, XmlElement> {
    const element = this.rows.get(row);
    if (!element) return new Map();
    let found = this.cache.get(element);
    if (!found) {
      found = new Map();
      let col = -1;
      for (const c of elements(element, "c")) {
        const ref = attr(c, "r");
        col = ref === undefined ? col + 1 : columnOf(ref);
        found.set(col, c);
      }
      this.cache.set(element, found);
    }
    return found;
  }

  style(row: number, col: number): number {
    const cell = this.cells(row).get(col);
    return Number((cell && attr(cell, "s")) ?? 0);
  }

  /** The `<f>` of a cell. */
  formulaElement(row: number, col: number): XmlElement | undefined {
    const cell = this.cells(row).get(col);
    return cell && child(cell, "f");
  }

  value(row: number, col: number): CellValue {
    const cell = this.cells(row).get(col);
    if (!cell) return null;
    const type = attr(cell, "t") ?? "n";
    if (type === "inlineStr") {
      const is = child(cell, "is");
      return is ? richText(is) : null;
    }
    const v = child(cell, "v");
    if (!v) return null;
    const text = textOf(v);
    if (type === "s") return this.context.strings[Number(text)] ?? "";
    if (type === "str" || type === "e") return decodeX(text);
    if (type === "b") return text.trim() === "1" || text.trim() === "true";
    if (type === "d") {
      const zoned = /[zZ]|[+-]\d\d:\d\d$/.test(text) || !text.includes("T");
      const time = Date.parse(zoned ? text : `${text}Z`);
      return Number.isNaN(time) ? text : time / 86400000 + 25569;
    }
    const n = Number(text);
    if (text.trim() === "" || !Number.isFinite(n)) return null;
    return this.context.date1904 &&
      this.context.styles.isDate(this.style(row, col))
      ? n + EPOCH_1904
      : n;
  }

  /** True when the cell shows something or holds a formula. */
  private filled(row: number, col: number): boolean {
    if (this.formulaElement(row, col)) return true;
    const v = this.value(row, col);
    return v !== null && String(v).trim() !== "";
  }

  /** The last row with a cell that is not blank; 0 when there is none. */
  lastRow(): number {
    const numbers = this.rowNumbers();
    for (let i = numbers.length - 1; i >= 0; i--) {
      const row = numbers[i] as number;
      for (const col of this.cells(row).keys())
        if (this.filled(row, col)) return row;
    }
    return 0;
  }

  /** One past the last column that has anything. */
  width(): number {
    let width = 0;
    for (const row of this.rows.keys())
      for (const col of this.cells(row).keys())
        if (col >= width && this.filled(row, col)) width = col + 1;
    return width;
  }

  private makeRow(row: number): XmlElement {
    return element(`${this.prefix}row`, { r: row });
  }

  /** The row, made this sheet's own so that it can be changed. */
  ownRow(row: number): XmlElement {
    let found = this.rows.get(row);
    if (!found) {
      found = this.makeRow(row);
      this.owned.add(found);
    } else if (!this.owned.has(found)) {
      found = clone(found);
      this.owned.add(found);
    }
    this.rows.set(row, found);
    this.dirty = true;
    return found;
  }

  /** Replaces the cell at `col`, keeping the row's cells in column order. */
  private put(row: number, col: number, cell: XmlElement): void {
    const element = this.ownRow(row);
    const cells = new Map(this.cells(row));
    cells.set(col, cell);
    for (const [at, c] of cells) setAttr(c, "r", address(row, at));
    opened(element).children = [...cells]
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => c);
    setAttr(element, "spans", undefined);
    this.cache.delete(element);
  }

  /** Writes a value; null clears it. The cell keeps its format unless `style` says otherwise. */
  setCell(row: number, col: number, value: CellValue, style?: number): void {
    const f = this.formulaElement(row, col);
    if (f && attr(f, "t") === "shared" && attr(f, "ref") !== undefined)
      this.expandShared();
    const s = style ?? this.style(row, col);
    const p = this.prefix;
    const attrs: Record<string, string | number | undefined> = {
      r: address(row, col),
      s: s === 0 ? undefined : s,
    };
    let body: XmlElement[] = [];
    if (typeof value === "string" && value !== "") {
      attrs.t = "inlineStr";
      const t = element(`${p}t`, { "xml:space": "preserve" });
      body = [element(`${p}is`, {}, [setText(t, encodeX(value))])];
    } else if (typeof value === "number") {
      const n =
        this.context.date1904 && this.context.styles.isDate(s)
          ? value - EPOCH_1904
          : value;
      body = [element(`${p}v`, {}, [String(n)])];
    } else if (typeof value === "boolean") {
      attrs.t = "b";
      body = [element(`${p}v`, {}, [value ? "1" : "0"])];
    }
    if (body.length === 0 && !this.cells(row).has(col) && s === 0) return;
    this.put(row, col, element(`${p}c`, attrs, body));
  }

  /** Writes a formula with no saved result. */
  setFormula(row: number, col: number, formula: string): void {
    const p = this.prefix;
    const s = this.style(row, col);
    this.put(
      row,
      col,
      element(`${p}c`, { r: address(row, col), s: s || undefined }, [
        element(`${p}f`, {}, [escapeText(formula)]),
      ]),
    );
  }

  /** Writes out each shared formula as a plain one in every cell that has it. */
  expandShared(): void {
    const masters = new Map<
      string,
      { text: string; row: number; col: number }
    >();
    const shared: { row: number; col: number; si: string }[] = [];
    for (const row of this.rowNumbers())
      for (const col of this.cells(row).keys()) {
        const f = this.formulaElement(row, col);
        if (!f || attr(f, "t") !== "shared") continue;
        const si = attr(f, "si") ?? "";
        const text = textOf(f);
        if (attr(f, "ref") !== undefined) masters.set(si, { text, row, col });
        shared.push({ row, col, si });
      }
    for (const { row, col, si } of shared) {
      const master = masters.get(si);
      const element = this.ownRow(row);
      this.cache.delete(element);
      const f = this.formulaElement(row, col) as XmlElement;
      for (const name of ["t", "si", "ref"]) setAttr(f, name, undefined);
      if (master)
        setText(
          f,
          shiftFormula(master.text, row - master.row, col - master.col),
        );
      else {
        const cell = this.cells(row).get(col) as XmlElement;
        cell.children = cell.children.filter((c) => c !== f);
      }
    }
  }

  /** Rewrites the addresses a moved row and its cells carry. */
  private renumber(element: XmlElement, row: number): XmlElement {
    const moved = clone(element);
    this.owned.add(moved);
    setAttr(moved, "r", row);
    let col = -1;
    for (const c of elements(moved, "c")) {
      const ref = attr(c, "r");
      col = ref === undefined ? col + 1 : columnOf(ref);
      setAttr(c, "r", address(row, col));
      const f = child(c, "f");
      const range = f && attr(f, "ref");
      if (f && range) {
        const area = parseArea(range);
        const by = row - area.rows[0];
        setAttr(
          f,
          "ref",
          areaText({ ...area, rows: [row, area.rows[1] + by] }),
        );
      }
    }
    return moved;
  }

  /** Moves rows as the map says; the new row, if any, is left empty. */
  applyRowMap(map: RowMap): void {
    const next = new Map<number, XmlElement>();
    for (const [row, element] of this.rows) {
      const to = mapRow(map, row);
      next.set(to, to === row ? element : this.renumber(element, to));
    }
    this.rows = next;
    this.dirty = true;
  }

  insertRow(row: number): void {
    const next = new Map<number, XmlElement>();
    for (const [at, element] of this.rows)
      next.set(
        at >= row ? at + 1 : at,
        at >= row ? this.renumber(element, at + 1) : element,
      );
    this.rows = next;
    this.dirty = true;
  }

  private dimension(numbers: number[]): void {
    const dimension = child(this.root, "dimension");
    if (!dimension) return;
    let last = 0;
    for (const row of numbers)
      for (const col of this.cells(row).keys()) last = Math.max(last, col);
    setAttr(
      dimension,
      "ref",
      areaText({
        rows: [1, numbers[numbers.length - 1] ?? 1],
        cols: [0, last],
      }),
    );
  }

  toXml(): string {
    const numbers = this.rowNumbers();
    this.dimension(numbers);
    let inner = "";
    let previous = 0;
    for (const row of numbers) {
      let element = this.rows.get(row) as XmlElement;
      // A row without `r` is one below the row before it.
      if (attr(element, "r") === undefined && previous + 1 !== row)
        element = setAttr(clone(element), "r", row);
      inner += serialize(element);
      previous = row;
    }
    const own = this.root.children.find(
      (c) => typeof c !== "string" && localName(c.name) === "sheetData",
    ) as XmlElement;
    opened(own).children = inner === "" ? [] : [inner];
    const xml = this.head + serialize(this.root);
    own.children = [];
    return xml;
  }
}
