/** One worksheet: its cells by row and column, and the order its parts must keep. */
import { formatRange, parseCell, shiftFormula } from "./refs";
import type { XmlElement } from "./xml";

/** Children of `<worksheet>` in schema order. */
const WORKSHEET_ORDER = [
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

interface Row {
  el: XmlElement;
  cells: Map<number, XmlElement>;
}

export interface FormulaCell {
  row: number;
  col: number;
  el: XmlElement;
  /** The formula of this cell, written out when the file only points to a shared one. */
  text: string;
}

const sharedId = (f: XmlElement): string | undefined =>
  f.get("t") === "shared" ? f.get("si") : undefined;

export class Sheet {
  private rows = new Map<number, Row>();
  /** Goes up with every change, so what was worked out from the cells can be kept until then. */
  revision = 0;

  constructor(
    readonly name: string,
    readonly part: string,
    readonly root: XmlElement,
    private readonly onChange: () => void,
  ) {
    this.index();
  }

  touch(): void {
    this.revision++;
    this.onChange();
  }

  get data(): XmlElement {
    return (
      this.root.first("sheetData") ?? this.insert(this.root.make("sheetData"))
    );
  }

  insert(el: XmlElement): XmlElement {
    return this.root.insertInOrder(el, WORKSHEET_ORDER);
  }

  /** Rows and cells may leave out their position: they then follow the one before. */
  private index(): void {
    this.rows = new Map<number, Row>();
    let row = 0;
    for (const el of this.root.first("sheetData")?.all("row") ?? []) {
      row = el.int("r") ?? row + 1;
      const cells = new Map<number, XmlElement>();
      let col = -1;
      for (const c of el.all("c")) {
        col = parseCell(c.get("r") ?? "")?.col ?? col + 1;
        cells.set(col, c);
      }
      this.rows.set(row, { el, cells });
    }
  }

  /** Row numbers with an element in the file, ascending. */
  rowNumbers(): number[] {
    return [...this.rows.keys()].sort((a, b) => a - b);
  }

  rowElement(row: number): XmlElement | undefined {
    return this.rows.get(row)?.el;
  }

  cells(row: number): ReadonlyMap<number, XmlElement> {
    return this.rows.get(row)?.cells ?? new Map<number, XmlElement>();
  }

  cell(row: number, col: number): XmlElement | undefined {
    return this.rows.get(row)?.cells.get(col);
  }

  /** The cell element, created in its place when the file has none. */
  ensureCell(row: number, col: number): XmlElement {
    const found = this.cell(row, col);
    if (found !== undefined) return found;
    let entry = this.rows.get(row);
    if (entry === undefined) {
      const el = this.data.make("row", { r: row });
      entry = { el, cells: new Map<number, XmlElement>() };
      this.rows.set(row, entry);
      this.data.children = this.rowNumbers().map(
        (r) => (this.rows.get(r) as Row).el,
      );
    }
    const c = entry.el.make("c", {
      r: formatRange({ r1: row, c1: col, r2: row, c2: col }),
    });
    const style = this.defaultStyle(entry.el, col);
    if (style !== 0) c.set("s", style);
    entry.cells.set(col, c);
    this.orderCells(entry);
    this.touch();
    return c;
  }

  private orderCells(entry: Row): void {
    const others = entry.el.elements().filter((e) => e.local !== "c");
    entry.el.children = [
      ...[...entry.cells].sort((a, b) => a[0] - b[0]).map(([, el]) => el),
      ...others,
    ];
    entry.el.unset("spans"); // optional, and it may no longer cover the cells
  }

  /** The format an empty cell shows: its row's, else its column's. */
  private defaultStyle(row: XmlElement, col: number): number {
    if (row.flag("customFormat")) return row.int("s") ?? 0;
    return this.columnStyle(col);
  }

  columnStyle(col: number): number {
    const range = this.root
      .first("cols")
      ?.all("col")
      .find(
        (c) => (c.int("min") ?? 0) <= col + 1 && (c.int("max") ?? 0) >= col + 1,
      );
    return range?.int("style") ?? 0;
  }

  style(row: number, col: number): number {
    const c = this.cell(row, col);
    if (c !== undefined) return c.int("s") ?? 0;
    const el = this.rowElement(row);
    return el === undefined
      ? this.columnStyle(col)
      : this.defaultStyle(el, col);
  }

  setStyle(row: number, col: number, style: number): void {
    const c = this.ensureCell(row, col);
    if ((c.int("s") ?? 0) === style) return;
    c.set("s", style);
    this.touch();
  }

  /** Every formula of the sheet, with shared ones written out for their cell. */
  formulas(): FormulaCell[] {
    const out: FormulaCell[] = [];
    const masters = new Map<string, FormulaCell>();
    for (const row of this.rowNumbers())
      for (const [col, c] of this.cells(row)) {
        const el = c.first("f");
        if (el === undefined) continue;
        const entry = { row, col, el, text: el.text() };
        const id = sharedId(el);
        if (id !== undefined && entry.text !== "") masters.set(id, entry);
        out.push(entry);
      }
    for (const entry of out) {
      const master = masters.get(sharedId(entry.el) ?? "");
      if (entry.text === "" && master !== undefined)
        entry.text = shiftFormula(
          master.text,
          entry.row - master.row,
          entry.col - master.col,
        );
    }
    return out;
  }

  /** Writes a formula of its own into the cell, so it no longer depends on a shared one. */
  setFormula(cell: FormulaCell, text: string): void {
    cell.el.setText(text);
    if (cell.el.get("t") === "shared")
      for (const name of ["t", "si", "ref"]) cell.el.unset(name);
    this.touch();
  }

  /** Before a cell is overwritten: when others take their formula from it, each of them gets its own. */
  unshare(c: XmlElement): void {
    const f = c.first("f");
    const id = f === undefined ? undefined : sharedId(f);
    if (f === undefined || id === undefined || f.text() === "") return;
    for (const cell of this.formulas())
      if (sharedId(cell.el) === id) this.setFormula(cell, cell.text);
  }

  /** Renumbers rows. `move` must not send two rows to one place. */
  moveRows(move: (row: number) => number): void {
    const next = new Map<number, Row>();
    for (const [row, entry] of this.rows) next.set(move(row), entry);
    this.rows = next;
    for (const [row, { el, cells }] of next) {
      el.set("r", row);
      for (const [col, c] of cells)
        c.set("r", formatRange({ r1: row, c1: col, r2: row, c2: col }));
    }
    this.data.children = this.rowNumbers().map(
      (r) => (this.rows.get(r) as Row).el,
    );
    this.touch();
  }

  /** Brings the used range up to date. */
  updateDimension(): void {
    const el = this.root.first("dimension");
    if (el === undefined) return;
    let r1 = Infinity;
    let c1 = Infinity;
    let r2 = 1;
    let c2 = 0;
    for (const [row, { cells }] of this.rows)
      for (const col of cells.keys()) {
        r1 = Math.min(r1, row);
        r2 = Math.max(r2, row);
        c1 = Math.min(c1, col);
        c2 = Math.max(c2, col);
      }
    el.set("ref", Number.isFinite(r1) ? formatRange({ r1, c1, r2, c2 }) : "A1");
  }
}
