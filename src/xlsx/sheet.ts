/** Rows and cells of one worksheet, edited in place in its XML. */
import { cellRef, parseRef, readCell, writeCell, type CellRead } from "./cells";
import { translateFormula } from "./formula";
import { Styles } from "./styles";
import {
  attr,
  child,
  createElement,
  elements,
  ensureChild,
  removeAttr,
  setAttr,
  setText,
  textOf,
  type XmlDocument,
  type XmlElement,
} from "./xml";

/** CT_Worksheet: the order its children must come in. */
export const WORKSHEET_ORDER = [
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
  "drawingHF",
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

export interface SheetRow {
  el: XmlElement;
  /** By 0-based column. */
  cells: Map<number, XmlElement>;
}

export class Worksheet {
  private index: Map<number, SheetRow> | undefined;
  /** Some row or cell leaves its position implied. */
  private implied = false;

  constructor(
    readonly path: string,
    readonly doc: XmlDocument,
    private readonly shared: (index: number) => string,
  ) {}

  get root(): XmlElement {
    return this.doc.root;
  }

  private get data(): XmlElement {
    return ensureChild(this.root, "sheetData", WORKSHEET_ORDER);
  }

  /** The rows by their 1-based number. */
  get rows(): Map<number, SheetRow> {
    if (this.index) return this.index;
    const index = new Map<number, SheetRow>();
    let number = 0;
    for (const el of elements(
      child(this.root, "sheetData") ?? this.root,
      "row",
    )) {
      const given = attr(el, "r");
      this.implied ||= given === undefined;
      number = given === undefined ? number + 1 : Number(given);
      const cells = new Map<number, XmlElement>();
      let col = -1;
      for (const c of elements(el, "c")) {
        const at = parseRef(attr(c, "r") ?? "");
        this.implied ||= at === null;
        col = at === null ? col + 1 : at.col;
        cells.set(col, c);
      }
      index.set(number, { el, cells });
    }
    this.index = index;
    return index;
  }

  /** Writes every position out, so rows and cells can move. */
  explicit(): void {
    const rows = this.rows;
    if (!this.implied) return;
    for (const [number, row] of rows) {
      setAttr(row.el, "r", String(number));
      for (const [col, c] of row.cells) setAttr(c, "r", cellRef(number, col));
    }
    this.implied = false;
  }

  read(row: number, col: number): CellRead | undefined {
    const c = this.rows.get(row)?.cells.get(col);
    return c ? readCell(c, this.shared) : undefined;
  }

  /** Every cell, as `grid[row - 1][col]`; gaps stay holes. */
  grid(): CellRead[][] {
    const out: CellRead[][] = [];
    for (const [number, row] of this.rows) {
      const cells: CellRead[] = [];
      for (const [col, c] of row.cells) cells[col] = readCell(c, this.shared);
      out[number - 1] = cells;
    }
    return out;
  }

  row(number: number): SheetRow {
    const found = this.rows.get(number);
    if (found) return found;
    this.explicit();
    const data = this.data;
    const el = createElement(data, "row", { r: number });
    const at = data.children.findIndex(
      (n) => n.type === "element" && Number(attr(n, "r")) > number,
    );
    if (at < 0) data.children.push(el);
    else data.children.splice(at, 0, el);
    const made: SheetRow = { el, cells: new Map() };
    this.rows.set(number, made);
    return made;
  }

  cell(row: number, col: number): XmlElement {
    const holder = this.row(row);
    const found = holder.cells.get(col);
    if (found) return found;
    this.explicit();
    const el = createElement(holder.el, "c", { r: cellRef(row, col) });
    let next: XmlElement | undefined;
    let nearest = Infinity;
    for (const [at, c] of holder.cells)
      if (at > col && at < nearest) [next, nearest] = [c, at];
    if (next)
      holder.el.children.splice(holder.el.children.indexOf(next), 0, el);
    else holder.el.children.push(el);
    holder.cells.set(col, el);
    // `spans` is a hint that a new cell would contradict.
    removeAttr(holder.el, "spans");
    return el;
  }

  style(row: number, col: number): number {
    const c = this.rows.get(row)?.cells.get(col);
    return c ? Number(attr(c, "s") ?? 0) : 0;
  }

  setStyle(row: number, col: number, style: number): void {
    Styles.apply(this.cell(row, col), style);
  }

  setValue(row: number, col: number, value: string | number): void {
    const found = this.rows.get(row)?.cells.get(col);
    if (value === "" && found === undefined) return;
    // Overwriting the cell a shared formula is defined in would lose it for the others.
    const f = found && child(found, "f");
    const group = f && attr(f, "ref") !== undefined && attr(f, "si");
    if (group) this.expandShared((_, si) => si === group);
    writeCell(this.cell(row, col), value);
  }

  /** Turns the shared formulas `pick` chooses into a plain formula in each cell. */
  expandShared(pick: (formula: string, group: string) => boolean): void {
    const masters = new Map<
      string,
      { row: number; col: number; formula: string }
    >();
    const members: { row: number; col: number; f: XmlElement; si: string }[] =
      [];
    for (const [row, { cells }] of this.rows)
      for (const [col, c] of cells) {
        const f = child(c, "f");
        if (!f || attr(f, "t") !== "shared") continue;
        const si = attr(f, "si") ?? "";
        if (attr(f, "ref") !== undefined)
          masters.set(si, { row, col, formula: textOf(f) });
        members.push({ row, col, f, si });
      }
    for (const { row, col, f, si } of members) {
      const master = masters.get(si);
      if (!master || !pick(master.formula, si)) continue;
      setText(
        f,
        translateFormula(master.formula, row - master.row, col - master.col),
      );
      for (const name of ["t", "si", "ref"]) removeAttr(f, name);
    }
  }

  /** Replaces the rows; each takes the number it is listed under. */
  setRows(rows: ReadonlyMap<number, SheetRow>): void {
    const data = this.data;
    const ordered = [...rows].sort((a, b) => a[0] - b[0]);
    for (const [number, row] of ordered) {
      setAttr(row.el, "r", String(number));
      for (const [col, c] of row.cells) setAttr(c, "r", cellRef(number, col));
    }
    data.children = ordered.map(([, row]) => row.el);
    this.index = new Map(ordered);
    this.implied = false;
  }

  /** Recomputes `<dimension>` when the sheet has one. */
  updateDimension(): void {
    const el = child(this.root, "dimension");
    if (!el) return;
    let [top, left, bottom, right] = [Infinity, Infinity, 0, 0];
    for (const [number, row] of this.rows)
      for (const col of row.cells.keys()) {
        top = Math.min(top, number);
        bottom = Math.max(bottom, number);
        left = Math.min(left, col);
        right = Math.max(right, col);
      }
    if (bottom === 0) return;
    const first = cellRef(top, left);
    const last = cellRef(bottom, right);
    setAttr(el, "ref", first === last ? first : `${first}:${last}`);
  }
}
