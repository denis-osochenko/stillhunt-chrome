/**
 * One tab: its rows and cells as slices of the text they came from, and everything around them
 * (`frame`) as text that is only spliced (excel LLD §4.3).
 */
import { unreadable } from "./error";
import { cellRef, parseArea, parseCell, printArea } from "./refs";
import { appendTo, parseXml, setAttr, splice, type Edit, type El } from "./xml";

/** The order Excel demands; a file that breaks it counts as damaged. */
export const BLOCK_ORDER = (
  "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr " +
  "sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate " +
  "customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations " +
  "hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks " +
  "customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing " +
  "legacyDrawingHF picture oleObjects controls webPublishItems tableParts extLst"
).split(" ");

export interface CellSlot {
  col: number;
  el: El;
}

interface RowSlot {
  number: number;
  /** The row's own element, or null for a row made here. */
  el: El | null;
  cells: CellSlot[];
  changed: boolean;
}

/** `outer` with its `r` attribute set to `ref`. */
function withRef(el: El, ref: string): string {
  const { outer } = el;
  if (outer.startsWith(` r="${ref}"`, 1 + el.qname.length)) return outer;
  const { start, end, text } = setAttr(el, "r", ref);
  return outer.slice(0, start - el.start) + text + outer.slice(end - el.start);
}

export class Worksheet {
  /** The part's text with nothing inside `sheetData`. */
  private frameEl: El;
  private rows: RowSlot[] = [];
  private rowsChanged = false;
  private frameChanged = false;
  /** A formula cell moved, changed or went: the calculation chain no longer holds. */
  formulasChanged = false;

  constructor(private readonly original: string) {
    const root = parseXml(original);
    const data = root.child("sheetData");
    if (root.name !== "worksheet" || data === undefined)
      throw unreadable("a tab without sheetData");
    this.frameEl = parseXml(
      `${original.slice(0, data.start)}<${data.qname}></${data.qname}>${original.slice(data.end)}`,
    );
    let number = 0;
    for (const el of data.children) {
      if (el.name !== "row") continue;
      const r = el.attr("r");
      number = r === undefined ? number + 1 : Number(r);
      let col = 0;
      const cells: CellSlot[] = [];
      for (const c of el.children) {
        if (c.name !== "c") continue;
        const ref = c.attr("r");
        col = ref === undefined ? col + 1 : (parseCell(ref)?.col ?? NaN);
        if (Number.isNaN(col)) throw unreadable(`cell ${ref}`);
        cells.push({ col, el: c });
      }
      if (!Number.isInteger(number)) throw unreadable(`row ${r}`);
      this.rows.push({ number, el, cells, changed: false });
    }
    if (this.rows.some((r, i) => r.number <= (this.rows[i - 1]?.number ?? 0)))
      throw unreadable("rows out of order");
  }

  get prefix(): string {
    return this.frameEl.prefix;
  }

  /** The tab without its rows. */
  get frame(): El {
    return this.frameEl;
  }

  get changed(): boolean {
    return this.rowsChanged || this.frameChanged;
  }

  /** Whether the part has any formula cell. */
  get hasFormulas(): boolean {
    return this.rows.some((r) => r.cells.some((c) => c.el.child("f")));
  }

  editFrame(edits: readonly Edit[]): void {
    const next = splice(this.frameEl.src, edits);
    if (next === this.frameEl.src) return;
    this.frameEl = parseXml(next);
    this.frameChanged = true;
  }

  /** Puts a block at its place in the schema order; `after` its equals. */
  insertBlock(name: string, xml: string): void {
    const place = BLOCK_ORDER.indexOf(name);
    const next = this.frameEl.children.find(
      (c) => BLOCK_ORDER.indexOf(c.name) > place,
    );
    this.editFrame([
      next === undefined
        ? appendTo(this.frameEl, xml)
        : { start: next.start, end: next.start, text: xml },
    ]);
  }

  /** Removes elements of the frame. */
  remove(els: readonly El[]): void {
    this.editFrame(els.map((e) => ({ start: e.start, end: e.end, text: "" })));
  }

  /** Rows with their cells, in order. */
  *eachRow(): Generator<{ number: number; cells: readonly CellSlot[] }> {
    for (const r of this.rows) yield r;
  }

  private row(number: number): RowSlot | undefined {
    let lo = 0;
    let hi = this.rows.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const row = this.rows[mid] as RowSlot;
      if (row.number === number) return row;
      if (row.number < number) lo = mid + 1;
      else hi = mid - 1;
    }
    return undefined;
  }

  cell(row: number, col: number): El | undefined {
    return this.row(row)?.cells.find((c) => c.col === col)?.el;
  }

  /** The style of a column, for a cell that is not there. */
  columnStyle(col: number): number {
    const found = this.frameEl
      .child("cols")
      ?.children.find(
        (c) => Number(c.attr("min")) <= col && Number(c.attr("max")) >= col,
      );
    return Number(found?.attr("style") ?? 0);
  }

  /** The style a cell has or, when it is not there, would get from its row or column. */
  styleAt(row: number, col: number): number {
    const cell = this.cell(row, col);
    if (cell !== undefined) return Number(cell.attr("s") ?? 0);
    const el = this.row(row)?.el;
    const custom = el?.attr("customFormat");
    return custom === "1" || custom === "true"
      ? Number(el?.attr("s") ?? 0)
      : this.columnStyle(col);
  }

  /** The row, made when it is not there. */
  private slotFor(row: number): RowSlot {
    const present = this.row(row);
    if (present) return present;
    const slot: RowSlot = { number: row, el: null, cells: [], changed: true };
    const at = this.rows.findIndex((r) => r.number > row);
    this.rows.splice(at < 0 ? this.rows.length : at, 0, slot);
    return slot;
  }

  cellsOf(row: number): readonly CellSlot[] {
    return this.row(row)?.cells ?? [];
  }

  /** The row's own element; its text is not followed by later edits. */
  rowElement(row: number): El | null {
    return this.row(row)?.el ?? null;
  }

  /** Gives the row other attributes; its cells stay. */
  setRowAttrs(row: number, attrs: string): void {
    const slot = this.slotFor(row);
    slot.el = parseXml(`<${this.prefix}row r="${row}"${attrs}/>`);
    slot.changed = true;
    this.rowsChanged = true;
  }

  /** Puts a whole cell element in its place; the row is made when it is not there. */
  setCell(row: number, col: number, xml: string): void {
    const el = parseXml(xml);
    const slot = this.slotFor(row);
    const at = slot.cells.findIndex((c) => c.col >= col);
    const present = slot.cells[at];
    if (present?.col === col) {
      if (present.el.outer === xml) return;
      if (present.el.child("f") || el.child("f")) this.formulasChanged = true;
      present.el = el;
    } else {
      if (el.child("f")) this.formulasChanged = true;
      slot.cells.splice(at < 0 ? slot.cells.length : at, 0, { col, el });
    }
    slot.changed = true;
    this.rowsChanged = true;
    this.cover(row, col);
  }

  /** Changes cells in place: `fn` gives a cell's new text, or null to keep it. */
  mapCells(fn: (el: El, row: number, col: number) => string | null): void {
    for (const r of this.rows)
      for (const c of r.cells) {
        const next = fn(c.el, r.number, c.col);
        if (next === null || next === c.el.outer) continue;
        c.el = parseXml(next);
        r.changed = true;
        this.rowsChanged = true;
        this.formulasChanged = true;
      }
  }

  /**
   * Rows go to where `to` says, and go away for null; a row takes its height and other
   * attributes along.
   */
  moveRows(to: (row: number) => number | null): void {
    let moved = false;
    const gone = new Set<RowSlot>();
    for (const r of this.rows) {
      const next = to(r.number);
      if (next === r.number) continue;
      moved = true;
      if (next === null) {
        gone.add(r);
        if (r.cells.some((c) => c.el.child("f"))) this.formulasChanged = true;
        continue;
      }
      r.number = next;
      r.changed = true;
      if (r.cells.some((c) => c.el.child("f"))) this.formulasChanged = true;
    }
    if (!moved) return;
    this.rows = this.rows.filter((r) => !gone.has(r));
    this.rows.sort((a, b) => a.number - b.number);
    this.rowsChanged = true;
  }

  /** `dimension` holds the cell. */
  private cover(row: number, col: number): void {
    const el = this.frameEl.child("dimension");
    const area = parseArea(el?.attr("ref") ?? "");
    if (el === undefined || area === null) return;
    const next = {
      top: Math.min(area.top, row),
      left: Math.min(area.left, col),
      bottom: Math.max(area.bottom, row),
      right: Math.max(area.right, col),
    };
    if (printArea(next) !== printArea(area))
      this.editFrame([setAttr(el, "ref", printArea(next))]);
  }

  private rowText(r: RowSlot): string {
    const { el, number } = r;
    if (el !== null && !r.changed && el.attr("r") !== undefined)
      return el.outer;
    const p = this.prefix;
    const cells = (): string =>
      r.cells.map((c) => withRef(c.el, cellRef(number, c.col))).join("");
    if (el === null) return `<${p}row r="${number}">${cells()}</${p}row>`;
    // `spans` is only a hint for reading, and wrong once a cell is added.
    let tag = el.openTag.replace(/\s+spans\s*=\s*(?:"[^"]*"|'[^']*')/, "");
    if (el.selfClosing) tag = `${tag.slice(0, -2)}>`;
    const open = parseXml(`${tag}</${el.qname}>`);
    const edit = setAttr(open, "r", String(number));
    return `${splice(open.src, [edit]).slice(0, -(el.qname.length + 3))}${r.changed ? cells() : el.inner}</${el.qname}>`;
  }

  get text(): string {
    if (!this.changed) return this.original;
    const { src } = this.frameEl;
    const data = this.frameEl.child("sheetData") as El;
    return (
      src.slice(0, data.openEnd) +
      this.rows.map((r) => this.rowText(r)).join("") +
      src.slice(data.closeStart)
    );
  }
}
