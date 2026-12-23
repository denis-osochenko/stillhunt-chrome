/** One worksheet part: its rows and cells, read and written in place. */
import type { Cell } from "@/tracker/parse";
import { unsupported } from "./file";
import { shiftFormula } from "./formulas";
import { cellName, mapRow, MAX_ROW, parseCell, type RowMove } from "./refs";
import {
  child,
  children,
  element,
  getAttr,
  local,
  prefixOf,
  removeAttr,
  removeChild,
  setAttr,
  setText,
  textContent,
  textElement,
  type XElement,
} from "./xml";

/** Child elements of a worksheet in the order the schema requires. */
const ORDER = [
  "sheetPr",
  "dimension",
  "sheetViews",
  "sheetFormatPr",
  "cols",
  "sheetData",
  "sheetCalcPr",
  "sheetProtection",
  "protectedRanges",
  "scenarios",
  "autoFilter",
  "sortState",
  "dataConsolidate",
  "customSheetViews",
  "mergeCells",
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
  "printOptions",
  "pageMargins",
  "pageSetup",
  "headerFooter",
  "rowBreaks",
  "colBreaks",
  "customProperties",
  "cellWatches",
  "ignoredErrors",
  "smartTags",
  "drawing",
  "legacyDrawing",
  "legacyDrawingHF",
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

/** Excel writes characters XML cannot hold as _xHHHH_. */
export const decodeExcelText = (s: string): string =>
  s.replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );

export const encodeExcelText = (s: string): string =>
  s.replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_").replace(
    // Exactly the characters XML 1.0 forbids, and CR.
    /[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g,
    (c) => `_x${c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}_`,
  );

/** The text of a `si` or `is` element: plain or rich runs, without phonetic hints. */
export function richText(el: XElement): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c === "string") continue;
    if (local(c.name) === "t") out += textContent(c);
    else if (local(c.name) === "r") {
      const t = child(c, "t");
      if (t) out += textContent(t);
    }
  }
  return decodeExcelText(out);
}

export class Worksheet {
  readonly p: string;
  private readonly data: XElement;
  private rows = new Map<number, XElement>();
  private readonly cells = new Map<XElement, Map<number, XElement>>();

  constructor(
    readonly root: XElement,
    /** Marks the part to be written. */
    readonly touch: () => void,
  ) {
    this.p = prefixOf(root.name);
    let data = child(root, "sheetData");
    if (!data) {
      data = element(`${this.p}sheetData`);
      this.insert(data);
    }
    this.data = data;
    this.index();
  }

  /** Rows and cells may omit their address; it is filled in (in memory). */
  private index(): void {
    let row = 0;
    for (const el of children(this.data, "row")) {
      const r = Number(getAttr(el, "r") ?? row + 1);
      row = r;
      setAttr(el, "r", String(r));
      this.rows.set(r, el);
      let col = -1;
      const map = new Map<number, XElement>();
      for (const c of children(el, "c")) {
        const ref = getAttr(c, "r");
        col = ref ? (parseCell(ref)?.col ?? col + 1) : col + 1;
        if (!ref) setAttr(c, "r", cellName(r, col));
        map.set(col, c);
      }
      this.cells.set(el, map);
    }
  }

  rowNumbers(): number[] {
    return [...this.rows.keys()].sort((a, b) => a - b);
  }

  row(r: number): XElement | undefined {
    return this.rows.get(r);
  }

  cellsOf(r: number): Map<number, XElement> {
    const row = this.rows.get(r);
    return (row && this.cells.get(row)) ?? new Map();
  }

  cell(r: number, c: number): XElement | undefined {
    return this.cellsOf(r).get(c);
  }

  private rowElements(): XElement[] {
    return this.rowNumbers().map((r) => this.rows.get(r) as XElement);
  }

  private ensureRow(r: number): XElement {
    let row = this.rows.get(r);
    if (row) return row;
    row = element(`${this.p}row`, { r });
    const after = this.data.children.findIndex(
      (c) => typeof c !== "string" && Number(getAttr(c, "r")) > r,
    );
    this.data.children.splice(
      after < 0 ? this.data.children.length : after,
      0,
      row,
    );
    this.rows.set(r, row);
    this.cells.set(row, new Map());
    return row;
  }

  ensureCell(r: number, c: number): XElement {
    const row = this.ensureRow(r);
    const map = this.cells.get(row) as Map<number, XElement>;
    let cell = map.get(c);
    if (cell) return cell;
    cell = element(`${this.p}c`, { r: cellName(r, c) });
    const after = row.children.findIndex(
      (x) =>
        typeof x !== "string" &&
        (parseCell(getAttr(x, "r") ?? "")?.col ?? -1) > c,
    );
    row.children.splice(after < 0 ? row.children.length : after, 0, cell);
    map.set(c, cell);
    removeAttr(row, "spans");
    return cell;
  }

  styleOf(cell: XElement | undefined): number {
    return Number((cell && getAttr(cell, "s")) ?? 0);
  }

  setStyle(cell: XElement, style: number): void {
    setAttr(cell, "s", String(style));
    this.touch();
  }

  /** The stored value; a formula's is the result last saved. Blank is "". */
  value(cell: XElement, strings: readonly string[]): Cell {
    const type = getAttr(cell, "t") ?? "n";
    if (type === "inlineStr") {
      const is = child(cell, "is");
      return is ? richText(is) : "";
    }
    const v = child(cell, "v");
    if (!v) return "";
    const raw = textContent(v);
    if (type === "s") return strings[Number(raw)] ?? "";
    if (type === "b") return raw === "1" || raw === "true";
    if (type === "str") return decodeExcelText(raw);
    if (type === "e" || type === "d") return raw;
    return raw === "" ? "" : Number(raw);
  }

  /**
   * Before a shared formula's first cell is written over, every cell that
   * borrows it gets its own copy.
   */
  private unshare(master: XElement): void {
    const f = child(master, "f");
    if (!f || getAttr(f, "t") !== "shared") return;
    const text = textContent(f);
    const at = parseCell(getAttr(master, "r") ?? "");
    if (text === "" || !at) return;
    const si = getAttr(f, "si");
    for (const cells of this.cells.values())
      for (const cell of cells.values()) {
        const other = child(cell, "f");
        if (!other || other === f || getAttr(other, "si") !== si) continue;
        const to = parseCell(getAttr(cell, "r") ?? "");
        if (getAttr(other, "t") !== "shared" || !to) continue;
        for (const name of ["t", "si", "ref"]) removeAttr(other, name);
        setText(other, shiftFormula(text, to.row - at.row, to.col - at.col));
      }
  }

  /** Puts a plain value in the cell, keeping its style. Strings are inline, so never a formula. */
  write(r: number, c: number, value: Cell): void {
    const cell = this.ensureCell(r, c);
    this.unshare(cell);
    cell.children = [];
    removeAttr(cell, "t");
    removeAttr(cell, "cm");
    removeAttr(cell, "vm");
    const p = this.p;
    if (typeof value === "number")
      cell.children.push(textElement(`${p}v`, String(value)));
    else if (typeof value === "boolean") {
      setAttr(cell, "t", "b");
      cell.children.push(textElement(`${p}v`, value ? "1" : "0"));
    } else if (value !== null && value !== "") {
      const text = encodeExcelText(value);
      setAttr(cell, "t", "inlineStr");
      const t = textElement(
        `${p}t`,
        text,
        text.trim() === text ? {} : { "xml:space": "preserve" },
      );
      cell.children.push(element(`${p}is`, {}, [t]));
    }
    this.touch();
  }

  /** A worksheet child by local name. */
  part(name: string): XElement | undefined {
    return child(this.root, name);
  }

  /** Adds a worksheet child where the schema wants it. */
  insert(el: XElement): XElement {
    const rank = ORDER.indexOf(local(el.name));
    const at = this.root.children.findIndex(
      (c) => typeof c !== "string" && ORDER.indexOf(local(c.name)) > rank,
    );
    this.root.children.splice(at < 0 ? this.root.children.length : at, 0, el);
    return el;
  }

  drop(el: XElement): void {
    removeChild(this.root, el);
  }

  /** Renumbers rows as `move` says; an inserted row takes the looks of the row it pushes down. */
  move(move: RowMove): void {
    if (move.kind === "insert") this.freeLastRow();
    const moved = new Map<number, XElement>();
    for (const row of this.rowElements()) {
      const from = Number(getAttr(row, "r"));
      const to = mapRow(move, from);
      setAttr(row, "r", String(to));
      for (const [col, cell] of this.cells.get(row) as Map<number, XElement>)
        setAttr(cell, "r", cellName(to, col));
      moved.set(to, row);
    }
    this.rows = moved;
    // Row elements keep their slots' surroundings; only their order changes.
    const ordered = this.rowElements();
    let next = 0;
    this.data.children = this.data.children.map((c) =>
      typeof c !== "string" && local(c.name) === "row"
        ? (ordered[next++] as XElement)
        : c,
    );
    if (move.kind === "insert") this.newRow(2, 3);
    this.touch();
  }

  /** An insert pushes rows down: the sheet's very last one has nowhere to go. */
  private freeLastRow(): void {
    const row = this.rows.get(MAX_ROW);
    if (!row) return;
    const used = [...this.cellsOf(MAX_ROW).values()].some(
      (cell) => child(cell, "v") || child(cell, "f") || child(cell, "is"),
    );
    if (used) throw unsupported("content in the very last row");
    removeChild(this.data, row);
    this.cells.delete(row);
    this.rows.delete(MAX_ROW);
  }

  private newRow(at: number, like: number): void {
    const source = this.rows.get(like);
    if (!source) return;
    const row = this.ensureRow(at);
    for (const name of ["s", "customFormat", "ht", "customHeight"]) {
      const value = getAttr(source, name);
      if (value !== undefined) setAttr(row, name, value);
    }
    for (const [col, cell] of this.cellsOf(like)) {
      const style = getAttr(cell, "s");
      if (style !== undefined) setAttr(this.ensureCell(at, col), "s", style);
    }
  }

  updateDimension(): void {
    const dimension = this.part("dimension");
    if (!dimension) return;
    let rows = 1;
    let cols = 0;
    for (const [r, row] of this.rows) {
      rows = Math.max(rows, r);
      for (const col of (this.cells.get(row) as Map<number, XElement>).keys())
        cols = Math.max(cols, col);
    }
    setAttr(dimension, "ref", `A1:${cellName(rows, cols)}`);
  }
}
