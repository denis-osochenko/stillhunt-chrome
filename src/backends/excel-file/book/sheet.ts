/**
 * One worksheet of a workbook: its rows and cells, found through an index that
 * is built once per sheet (excel HLD §4). Rows and columns are 0-based here;
 * the file numbers rows from 1.
 */
import type { RowMap } from "../refs/row-map";
import { formatCell, formatRange, parseCell } from "../refs/a1";
import type { Package } from "../container/package";
import {
  XmlError,
  attr,
  child as childOf,
  childrenOf,
  element,
  isElement,
  localName,
  prefixOf,
  setAttr,
  type XmlElement,
  type XmlNode,
} from "../container/xml";
import { readCell, writeCell } from "./cells";
import { SHEET_ORDER, ensureIn, insertInOrder } from "./sheet-order";

export { SHEET_ORDER, ensureIn, insertInOrder };
import type { Cell } from "@/tracker/parse";
import { dropLinksAt } from "./hyperlinks";

interface Index {
  /** Rows by 0-based row number. */
  rows: Map<number, XmlElement>;
  /** Cells by 0-based row, then 0-based column. */
  cells: Map<number, Map<number, XmlElement>>;
}

/** A non-negative whole number from an attribute, or undefined when it is absent or not one. */
function wholeAttr(el: XmlElement, name: string): number | undefined {
  const v = attr(el, name);
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined;
}

function rowNumber(el: XmlElement): number {
  return Number(attr(el, "r"));
}

function columnOf(el: XmlElement): number {
  return parseCell(attr(el, "r") ?? "")?.col ?? -1;
}

/** Inserts `el` before the first row or cell for which `after` holds, else at the end. */
function placeBefore(
  parent: XmlElement,
  el: XmlElement,
  after: (existing: XmlElement) => boolean,
): void {
  const at = parent.children.findIndex(
    (n: XmlNode) => isElement(n) && after(n),
  );
  if (at < 0) parent.children.push(el);
  else parent.children.splice(at, 0, el);
}

export class Sheet {
  readonly part: string;
  readonly title: string;
  private readonly pkg: Package;
  private readonly shared: readonly string[];
  /** Called when a cell that held a formula is written over: the workbook drops its calculation chain. */
  private readonly onFormulaReplaced: () => void;
  private index: Index | undefined;

  constructor(
    pkg: Package,
    part: string,
    title: string,
    shared: readonly string[] = [],
    onFormulaReplaced: () => void = () => {},
  ) {
    this.pkg = pkg;
    this.part = part;
    this.title = title;
    this.onFormulaReplaced = onFormulaReplaced;
    this.shared = shared;
  }

  get root(): XmlElement {
    return this.pkg.xml(this.part).root;
  }

  /**
   * Rows and cells by position. A row or cell without `r` gets the position it
   * implies; that is not a change to the part.
   */
  private ensureIndex(): Index {
    if (this.index) return this.index;
    const rows = new Map<number, XmlElement>();
    const cells = new Map<number, Map<number, XmlElement>>();
    const data = childOf(this.root, "sheetData");
    let nextRow = 0;
    for (const row of data ? childrenOf(data, "row") : []) {
      const r = attr(row, "r");
      const row0 = r === undefined ? nextRow : rowFromAttr(r) - 1;
      if (r === undefined) setAttr(row, "r", String(row0 + 1));
      nextRow = row0 + 1;
      rows.set(row0, row);
      const byCol = new Map<number, XmlElement>();
      let nextCol = 0;
      for (const c of childrenOf(row, "c")) {
        const ref = attr(c, "r");
        let col0 = nextCol;
        if (ref === undefined) {
          setAttr(c, "r", formatCell({ row: row0 + 1, col: col0 }));
        } else {
          const pos = parseCell(ref);
          if (!pos || pos.row !== row0 + 1)
            throw new XmlError(`cell ${ref} is not in row ${row0 + 1}`);
          col0 = pos.col;
        }
        nextCol = col0 + 1;
        byCol.set(col0, c);
      }
      cells.set(row0, byCol);
    }
    this.index = { rows, cells };
    return this.index;
  }

  /** The values of the sheet, from row 1 to the last row with a value; each row ends at its last value. */
  table(): Cell[][] {
    let last = -1;
    const filled = new Map<number, Cell[]>();
    for (const [row0, byCol] of this.ensureIndex().cells) {
      const values: Cell[] = [];
      for (const [col0, c] of byCol) {
        const v = readCell(c, this.shared);
        if (v === null || v === "") continue;
        values[col0] = v;
      }
      if (values.length === 0) continue;
      filled.set(row0, values);
      if (row0 > last) last = row0;
    }
    const out: Cell[][] = [];
    for (let r = 0; r <= last; r++) {
      const row = filled.get(r) ?? [];
      out.push(Array.from({ length: row.length }, (_, c) => row[c] ?? null));
    }
    return out;
  }

  /** The cells that hold a formula, as "row0:col0". */
  formulas(): Set<string> {
    const out = new Set<string>();
    for (const [row0, byCol] of this.ensureIndex().cells) {
      for (const [col0, c] of byCol) {
        if (childOf(c, "f")) out.add(`${row0}:${col0}`);
      }
    }
    return out;
  }

  /** Whether a row (1-based) holds a cell with a value or a formula. */
  hasContentIn(row1: number): boolean {
    const byCol = this.ensureIndex().cells.get(row1 - 1);
    if (!byCol) return false;
    for (const c of byCol.values()) {
      if (childOf(c, "f")) return true;
      const v = readCell(c, this.shared);
      if (v !== null && v !== "") return true;
    }
    return false;
  }

  cell(row0: number, col0: number): XmlElement | undefined {
    return this.ensureIndex().cells.get(row0)?.get(col0);
  }

  /**
   * The style of a cell: a cell that exists has its own `s` (0 when none, as Excel
   * reads it); a cell that does not exist takes its row's style, when the row has
   * `customFormat`, else its column's style.
   */
  styleAt(row0: number, col0: number): number {
    const c = this.cell(row0, col0);
    if (c) return wholeAttr(c, "s") ?? 0;
    const row = this.ensureIndex().rows.get(row0);
    if (
      row &&
      (attr(row, "customFormat") === "1" ||
        attr(row, "customFormat") === "true")
    ) {
      const s = wholeAttr(row, "s");
      if (s !== undefined) return s;
    }
    const cols = childOf(this.root, "cols");
    const col = cols
      ? childrenOf(cols, "col").find((el) => {
          const min = wholeAttr(el, "min");
          const max = wholeAttr(el, "max");
          return (
            min !== undefined &&
            max !== undefined &&
            min <= col0 + 1 &&
            col0 + 1 <= max
          );
        })
      : undefined;
    return (col && wholeAttr(col, "style")) ?? 0;
  }

  /**
   * Writes a value into a cell, creating the row and the cell in order. A new cell
   * takes `style`, else the style the position already has. A hyperlink on that cell
   * whose address is the old text is dropped when the text changes; with `unlink`
   * every external link of the cell is dropped.
   */
  set(
    row0: number,
    col0: number,
    value: Cell,
    style?: number,
    unlink = false,
  ): void {
    const index = this.ensureIndex();
    const data = ensureIn(this.root, SHEET_ORDER, "sheetData");
    const inherited = this.styleAt(row0, col0);
    let row = index.rows.get(row0);
    if (!row) {
      row = this.el("row", { r: String(row0 + 1) });
      const made = row;
      placeBefore(
        data,
        made,
        (n) => localName(n.name) === "row" && rowNumber(n) > row0 + 1,
      );
      index.rows.set(row0, made);
      index.cells.set(row0, new Map());
    }
    const byCol = index.cells.get(row0) ?? new Map<number, XmlElement>();
    index.cells.set(row0, byCol);
    let c = byCol.get(col0);
    const isNew = c === undefined;
    if (!c) {
      const made = this.el("c", {
        r: formatCell({ row: row0 + 1, col: col0 }),
      });
      placeBefore(
        row,
        made,
        (n) => localName(n.name) === "c" && columnOf(n) > col0,
      );
      byCol.set(col0, made);
      c = made;
    }
    const want = style ?? (isNew ? inherited : undefined);
    if (want !== undefined)
      setAttr(c, "s", want === 0 ? undefined : String(want));
    const old = readCell(c, this.shared);
    // The Link column drops its external links whatever their target (`unlink`).
    const text = typeof old === "string" && !unlink ? old : undefined;
    if (old !== value && (unlink || typeof old === "string"))
      this.dropHyperlink(formatCell({ row: row0 + 1, col: col0 }), text);
    if (childOf(c, "f")) this.onFormulaReplaced();
    writeCell(c, value);
    this.touch();
  }

  /** Removes the hyperlink of one cell when its target is the text the cell had. */
  private dropHyperlink(ref: string, oldText: string | undefined): void {
    const hyperlinks = childOf(this.root, "hyperlinks");
    if (!hyperlinks) return;
    dropLinksAt(this.pkg, this.part, hyperlinks, ref, oldText);
    if (childrenOf(hyperlinks, "hyperlink").length === 0)
      this.dropChild(hyperlinks);
  }

  /** The child of the worksheet named `local`. */
  child(local: string): XmlElement | undefined {
    return childOf(this.root, local);
  }

  ensureChild(local: string): XmlElement {
    return ensureIn(this.root, SHEET_ORDER, local);
  }

  insertChild(el: XmlElement): void {
    insertInOrder(this.root, SHEET_ORDER, el);
  }

  dropChild(el: XmlElement): void {
    const root = this.root;
    root.children = root.children.filter((n) => n !== el);
  }

  /**
   * Moves the rows of the sheet to the places of a row map: each row element keeps
   * its attributes and its cells keep their columns. Formulas are not changed here.
   */
  moveRows(map: RowMap): void {
    if (map.identity) return;
    this.ensureIndex();
    const data = childOf(this.root, "sheetData");
    if (!data) return;
    const rows = childrenOf(data, "row");
    const gone = new Set(rows.filter((row) => map.drops(rowNumber(row))));
    data.children = data.children.filter((n) => !gone.has(n as XmlElement));
    const moved = rows
      .filter((row) => !gone.has(row))
      .map((row) => {
        const to = map.row(rowNumber(row));
        setAttr(row, "r", String(to));
        for (const c of childrenOf(row, "c")) {
          const pos = parseCell(attr(c, "r") ?? "");
          if (pos) setAttr(c, "r", formatCell({ row: to, col: pos.col }));
        }
        return { row, to };
      });
    // The row elements take the slots they had among the children, in their new order.
    const slots: number[] = [];
    data.children.forEach((n, i) => {
      if (isElement(n) && localName(n.name) === "row") slots.push(i);
    });
    const sorted = [...moved].sort((a, b) => a.to - b.to);
    slots.forEach((slot, k) => {
      const next = sorted[k];
      if (next) data.children[slot] = next.row;
    });
    this.index = undefined;
    this.fitDimension();
    this.touch();
  }

  /** Sets the dimension to the cells that exist, when the part has one. */
  private fitDimension(): void {
    const dim = childOf(this.root, "dimension");
    if (!dim || attr(dim, "ref") === undefined) return;
    let r0 = Number.POSITIVE_INFINITY;
    let r1 = -1;
    let c0 = Number.POSITIVE_INFINITY;
    let c1 = -1;
    for (const [row0, byCol] of this.ensureIndex().cells) {
      for (const col0 of byCol.keys()) {
        r0 = Math.min(r0, row0);
        r1 = Math.max(r1, row0);
        c0 = Math.min(c0, col0);
        c1 = Math.max(c1, col0);
      }
    }
    if (r1 < 0) return;
    setAttr(
      dim,
      "ref",
      formatRange({
        from: { row: r0 + 1, col: c0 },
        to: { row: r1 + 1, col: c1 },
      }),
    );
  }

  /** An element in the worksheet's namespace prefix. */
  el(
    local: string,
    attrs: Record<string, string> = {},
    children: XmlNode[] = [],
  ): XmlElement {
    return element(prefixOf(this.root.name) + local, attrs, children);
  }

  touch(): void {
    this.pkg.touch(this.part);
  }
}

function rowFromAttr(r: string): number {
  const n = Number(r);
  if (!Number.isInteger(n) || n < 1) throw new XmlError(`bad row number ${r}`);
  return n;
}
