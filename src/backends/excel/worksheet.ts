/** One tab of the workbook: its cells as the tracker reads them, and single-cell writes that keep everything else. */
import { localDateToSerial, toLocalDate } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import type { RowMove } from "./row-move";
import {
  boundsText,
  columnNumber,
  parseBounds,
  shiftFormula,
  type Bounds,
} from "./refs";
import { columnLetter } from "@/tracker/formulas";
import { formatNumber, isDateFormat, type Styles } from "./styles";
import { insertInOrder, SHEET_ORDER } from "./workbook";
import { XmlElement } from "./xml";

/** Days between the two date systems a workbook may count in. */
const DAYS_1904 = 1462;

const cellColumn = (ref: string): number =>
  columnNumber(ref.replace(/\d+$/, ""));

/** Control characters XML cannot hold are written as `_x000D_`; Excel reads them back. */
const decodeText = (s: string): string =>
  s.includes("_x")
    ? s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
    : s;
const encodeText = (s: string): string =>
  s
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(
      /[\u0000-\u0008\u000B-\u001F\uFFFE\uFFFF]/g,
      (c) =>
        `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    );

/** The text of a string item: its runs joined, phonetic hints left out. */
export function richText(item: XmlElement): string {
  let out = "";
  for (const el of item.elements())
    if (el.local === "t") out += decodeText(el.text());
    else if (el.local === "r") out += richText(el);
  return out;
}

export interface SheetTable {
  cells: Cell[][];
  /** "rowIndex:columnIndex" of formula cells. */
  formulas: Set<string>;
  /** "rowIndex:columnIndex" of cells holding a number or a boolean, with the text the cell shows. */
  shown: Map<string, string>;
}

export class Worksheet {
  private readonly data: XmlElement;
  private rows: Map<number, XmlElement>;

  constructor(
    readonly name: string,
    readonly part: string,
    readonly root: XmlElement,
    private readonly strings: readonly string[],
    private readonly styles: Styles,
    private readonly date1904: boolean,
    /** Called on every change. */
    private readonly touch: () => void,
  ) {
    let data = root.child("sheetData");
    if (data === undefined) {
      data = root.make("sheetData");
      insertInOrder(root, data, SHEET_ORDER);
    }
    this.data = data;
    this.rows = new Map();
    let next = 1;
    for (const row of data.elements("row")) {
      const r = Number(row.get("r") ?? next);
      if (!row.attrs.has("r")) row.set("r", r);
      this.rows.set(r, row);
      next = r + 1;
      let col = 1;
      for (const c of row.elements("c")) {
        const ref = c.attrs.get("r");
        if (ref === undefined) c.set("r", columnLetter(col - 1) + r);
        else col = cellColumn(ref);
        col++;
      }
    }
  }

  private value(c: XmlElement): Cell {
    const type = c.attrs.get("t") ?? "n";
    if (type === "inlineStr") {
      const is = c.child("is");
      return is === undefined ? "" : richText(is);
    }
    const raw = c.child("v")?.text();
    if (raw === undefined || raw === "") return "";
    if (type === "s") return this.strings[Number(raw)] ?? "";
    if (type === "b") return raw === "1" || raw === "true";
    if (type === "str") return decodeText(raw);
    if (type === "e") return raw;
    if (type === "d") return raw.slice(0, 10);
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    return this.date1904 && isDateFormat(this.format(c)) ? n + DAYS_1904 : n;
  }

  private format(c: XmlElement): string {
    return this.styles.formatOf(Number(c.attrs.get("s") ?? 0));
  }

  /** Every cell up to the last row that holds something; blanks are "". */
  table(): SheetTable {
    const cells: Cell[][] = [];
    const formulas = new Set<string>();
    const shown = new Map<string, string>();
    for (const [r, row] of [...this.rows].sort((a, b) => a[0] - b[0])) {
      const line: Cell[] = [];
      for (const c of row.elements("c")) {
        const col = cellColumn(c.attrs.get("r") as string) - 1;
        const formula = c.child("f") !== undefined;
        if (formula) formulas.add(`${r - 1}:${col}`);
        const v = this.value(c);
        if (v === "" && !formula) continue;
        while (line.length < col) line.push("");
        line[col] = v;
        if (typeof v === "number")
          shown.set(`${r - 1}:${col}`, formatNumber(v, this.format(c)));
        else if (typeof v === "boolean")
          shown.set(`${r - 1}:${col}`, v ? "TRUE" : "FALSE");
      }
      if (line.length === 0) continue;
      while (cells.length < r - 1) cells.push([]);
      cells[r - 1] = line;
    }
    return { cells, formulas, shown };
  }

  /** Row elements with their numbers, in sheet order. */
  *cells(): Generator<{ row: number; cell: XmlElement }> {
    for (const [row, el] of this.rows)
      for (const cell of el.elements("c")) yield { row, cell };
  }

  cell(row: number, column: number): XmlElement | undefined {
    const ref = columnLetter(column) + row;
    return this.rows
      .get(row)
      ?.elements("c")
      .find((c) => c.attrs.get("r") === ref);
  }

  /** The background of a cell (0-based column), or null. */
  fill(row: number, column: number): string | null {
    return this.styles.fillOf(
      Number(this.cell(row, column)?.attrs.get("s") ?? 0),
    );
  }

  private ensureRow(row: number): XmlElement {
    const known = this.rows.get(row);
    if (known !== undefined) return known;
    const el = this.data.make("row", { r: row });
    const at = this.data.children.findIndex(
      (c) => typeof c !== "string" && Number(c.attrs.get("r")) > row,
    );
    if (at < 0) this.data.children.push(el);
    else this.data.children.splice(at, 0, el);
    this.rows.set(row, el);
    return el;
  }

  /** The style a new cell takes: its row's, else its column's. */
  private inherited(row: XmlElement, column: number): string | undefined {
    if (row.get("customFormat") === "1") return row.get("s");
    return this.root
      .child("cols")
      ?.elements("col")
      .find(
        (c) =>
          Number(c.get("min")) <= column + 1 &&
          Number(c.get("max")) >= column + 1,
      )
      ?.get("style");
  }

  private ensureCell(row: number, column: number): XmlElement {
    const known = this.cell(row, column);
    if (known !== undefined) return known;
    const line = this.ensureRow(row);
    const el = line.make("c", { r: columnLetter(column) + row });
    const style = this.inherited(line, column);
    if (style !== undefined) el.set("s", style);
    const at = line.children.findIndex(
      (c) =>
        typeof c !== "string" &&
        c.local === "c" &&
        cellColumn(c.attrs.get("r") as string) > column + 1,
    );
    if (at < 0) line.children.push(el);
    else line.children.splice(at, 0, el);
    line.attrs.delete("spans"); // a hint, wrong once the row grows
    return el;
  }

  /** Writes text, or a date when `isDate` and the value is one; "" empties the cell. The cell keeps its format. */
  write(row: number, column: number, value: string, isDate = false): void {
    if (value === "" && this.cell(row, column) === undefined) return;
    const c = this.ensureCell(row, column);
    c.children = c
      .elements()
      .filter((e) => e.local !== "v" && e.local !== "f" && e.local !== "is");
    for (const a of ["t", "cm", "vm"]) c.attrs.delete(a);
    const day = isDate ? toLocalDate(value) : undefined;
    if (day !== undefined) {
      const serial = localDateToSerial(day) - (this.date1904 ? DAYS_1904 : 0);
      c.set("s", this.styles.asDate(Number(c.attrs.get("s") ?? 0)));
      c.children.unshift(c.make("v", {}, [String(serial)]));
    } else if (value !== "") {
      const t = c.make("t", { "xml:space": "preserve" });
      t.setText(encodeText(value.replace(/\r\n?/g, "\n")));
      c.set("t", "inlineStr");
      c.children.unshift(c.make("is", {}, [t]));
    }
    this.touch();
  }

  /** Gives a cell another format; `style` gets its present one. */
  restyle(row: number, column: number, style: (s: number) => number): void {
    const c = this.ensureCell(row, column);
    c.set("s", style(Number(c.attrs.get("s") ?? 0)));
    this.touch();
  }

  /** Writes out formulas Excel stores once for several cells, so each can move on its own. */
  expandShared(wanted: (formula: string) => boolean = () => true): void {
    const masters = new Map<
      string,
      { formula: string; row: number; col: number }
    >();
    const shared = [...this.cells()].filter(
      ({ cell }) => cell.child("f")?.attrs.get("t") === "shared",
    );
    for (const { row, cell } of shared) {
      const f = cell.child("f") as XmlElement;
      const formula = f.text();
      if (formula !== "")
        masters.set(f.attrs.get("si") ?? "", {
          formula,
          row,
          col: cellColumn(cell.attrs.get("r") as string),
        });
    }
    for (const { row, cell } of shared) {
      const f = cell.child("f") as XmlElement;
      const master = masters.get(f.attrs.get("si") ?? "");
      if (master === undefined || !wanted(master.formula)) continue;
      const col = cellColumn(cell.attrs.get("r") as string);
      if (f.text() === "")
        f.setText(
          shiftFormula(master.formula, row - master.row, col - master.col),
        );
      for (const a of ["t", "si", "ref"]) f.attrs.delete(a);
      this.touch();
    }
  }

  /** Puts every row in its new place; a new row takes the formats of the first job. */
  moveRows(move: RowMove): void {
    const pattern = this.rows.get(2);
    const moved = new Map<number, XmlElement>();
    for (const [r, row] of this.rows) moved.set(move.row(r), row);
    if (move.inserted !== null) {
      const row = this.data.make("row", { r: move.inserted });
      for (const a of ["s", "customFormat"]) {
        const v = pattern?.attrs.get(a);
        if (v !== undefined) row.attrs.set(a, v);
      }
      row.children = (pattern?.elements("c") ?? []).flatMap((c) => {
        const s = c.attrs.get("s");
        return s === undefined
          ? []
          : [row.make("c", { r: c.attrs.get("r") as string, s })];
      });
      moved.set(move.inserted, row);
    }
    this.rows = new Map([...moved].sort((a, b) => a[0] - b[0]));
    for (const [r, row] of this.rows) {
      if (row.attrs.get("r") !== String(r) || r === move.inserted) {
        row.set("r", r);
        for (const c of row.elements("c"))
          c.set("r", (c.attrs.get("r") as string).replace(/\d+$/, String(r)));
      }
    }
    this.data.children = [...this.rows.values()];
    this.touch();
  }

  /** Updates the used area the sheet states, when it states one. */
  updateDimension(): void {
    const dimension = this.root.child("dimension");
    if (dimension === undefined) return;
    let box: Bounds | null = null;
    for (const { row, cell } of this.cells()) {
      const col = cellColumn(cell.attrs.get("r") as string);
      box =
        box === null
          ? { top: row, bottom: row, left: col, right: col }
          : {
              top: Math.min(box.top, row),
              bottom: Math.max(box.bottom, row),
              left: Math.min(box.left, col),
              right: Math.max(box.right, col),
            };
    }
    if (box !== null) dimension.set("ref", boundsText(box));
  }

  /** Removes the link of a cell whose text was replaced: it would still open the old address. */
  dropLink(row: number, column: number): void {
    const list = this.root.child("hyperlinks");
    for (const link of list?.elements("hyperlink") ?? []) {
      const b = parseBounds(link.get("ref") ?? "");
      if (
        b?.top === row &&
        b.bottom === row &&
        b.left === column + 1 &&
        b.right === column + 1
      )
        list?.remove(link);
    }
    if (list?.elements().length === 0) this.root.remove(list);
  }
}
