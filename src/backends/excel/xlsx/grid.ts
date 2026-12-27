/** The rows and cells of one worksheet. Rows and columns are 1-based, as in the file. */
import { cellName, parseBox } from "./refs";
import type { XmlElement } from "./xml";

interface Row {
  el: XmlElement;
  cells: Map<number, XmlElement>;
}

/** The element for `key` among `children`, or a new one from `make` in its place by order of the keys in `known`. */
function insertInOrder(
  parent: XmlElement,
  known: ReadonlyMap<number, XmlElement>,
  key: number,
  el: XmlElement,
): void {
  let next: { key: number; el: XmlElement } | undefined;
  for (const [k, other] of known)
    if (k > key && (next === undefined || k < next.key))
      next = { key: k, el: other };
  const at = next ? parent.children.indexOf(next.el) : parent.children.length;
  parent.children.splice(at, 0, el);
}

export class Grid {
  private rows = new Map<number, Row>();
  private readonly data: XmlElement;

  constructor(private readonly sheet: XmlElement) {
    const data = sheet.first("sheetData");
    this.data = data ?? sheet.make("sheetData");
    if (!data) sheet.children.push(this.data);
    let number = 0;
    for (const el of this.data.all("row")) {
      // A position may be left out: the element then follows the one before it.
      number = Number(el.attr("r") ?? number + 1);
      const cells = new Map<number, XmlElement>();
      let col = 0;
      for (const c of el.all("c")) {
        col = parseBox(c.attr("r") ?? "")?.c1 ?? col + 1;
        cells.set(col, c);
      }
      this.rows.set(number, { el, cells });
    }
  }

  cell(row: number, col: number): XmlElement | undefined {
    return this.rows.get(row)?.cells.get(col);
  }

  /** The cells of one row by column. */
  row(row: number): ReadonlyMap<number, XmlElement> {
    return this.rows.get(row)?.cells ?? new Map<number, XmlElement>();
  }

  /** Every cell, row by row. */
  *cells(): Generator<{ row: number; col: number; cell: XmlElement }> {
    for (const [row, { cells }] of this.rows)
      for (const [col, cell] of cells) yield { row, col, cell };
  }

  rowNumbers(): number[] {
    return [...this.rows.keys()];
  }

  /** The style a new cell takes from its row, else from its column. */
  private inherited(row: XmlElement, col: number): string | undefined {
    const own = row.attr("s");
    if (own !== undefined && row.attr("customFormat") === "1") return own;
    return this.sheet
      .first("cols")
      ?.all("col")
      .find((c) => Number(c.attr("min")) <= col && col <= Number(c.attr("max")))
      ?.attr("style");
  }

  /** The cell, added when the file has none there. */
  ensure(row: number, col: number): XmlElement {
    let r = this.rows.get(row);
    if (r === undefined) {
      const el = this.data.make("row", { r: row });
      insertInOrder(
        this.data,
        new Map([...this.rows].map(([n, x]) => [n, x.el])),
        row,
        el,
      );
      r = { el, cells: new Map() };
      this.rows.set(row, r);
    }
    let cell = r.cells.get(col);
    if (cell === undefined) {
      cell = this.data.make("c", { r: cellName(row, col) });
      const style = this.inherited(r.el, col);
      if (style !== undefined) cell.set("s", style);
      insertInOrder(r.el, r.cells, col, cell);
      r.cells.set(col, cell);
      r.el.set("spans", null); // optional, and now too narrow
      this.number(row, r);
    }
    return cell;
  }

  /** Writes the positions of a row's cells, also where the file left them out. */
  private number(row: number, r: Row): void {
    r.el.set("r", row);
    for (const [col, cell] of r.cells) {
      const name = cellName(row, col);
      if (cell.attr("r") !== name) cell.set("r", name);
    }
  }

  /** Moves whole rows, with their heights, styles and cells. */
  moveRows(to: (row: number) => number): void {
    const moved = [...this.rows]
      .map(([n, r]) => [to(n), r] as const)
      .sort((a, b) => a[0] - b[0]);
    this.rows = new Map(moved);
    for (const [n, r] of moved) this.number(n, r);
    this.data.children.splice(
      0,
      this.data.children.length,
      ...moved.map(([, r]) => r.el),
    );
    this.fitDimension();
  }

  /** `dimension` names the used range; other programs size their view by it. */
  fitDimension(): void {
    const el = this.sheet.first("dimension");
    if (el === undefined) return;
    let [rows, cols] = [1, 1];
    for (const { row, col } of this.cells()) {
      rows = Math.max(rows, row);
      cols = Math.max(cols, col);
    }
    const ref = `A1:${cellName(rows, cols)}`;
    if (el.attr("ref") !== ref) el.set("ref", ref);
  }
}
