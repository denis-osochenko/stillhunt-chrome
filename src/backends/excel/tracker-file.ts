/** A workbook read as a tracker: its document, and the writes that keep the file and the document in step. */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { localDateToSerial, toLocalDate } from "@/tracker/dates";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { MAIN_TITLE, SETTINGS_TITLE, STATUSES_TITLE } from "@/tracker/tabs";
import { typedCells } from "../ops/formula-cells";
import type { CellEdit, TrackerDocument } from "../ops/table-ops";
import { RefMover } from "./move-refs";
import { SheetMover } from "./move-sheet";
import { cannotKeep } from "./ooxml/errors";
import { formatNumber } from "./ooxml/number-format";
import { mapFormula, MAX_ROW, parseRange } from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { XmlElement } from "./ooxml/xml";
import { RowMove } from "./row-move";
import { Workbook } from "./workbook";

export type SideTab = "statuses" | "settings" | "categories";
export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  settings: SETTINGS_TITLE,
  categories: CATEGORIES_TITLE,
};
/** Column B of Categories: the colour is the cell's fill, not its text. */
const COLOR_COLUMN = 1;

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** The tab named `Tracker` (any case), else the first one that is not a side tab. */
function pickMain(wb: Workbook): Sheet {
  const side = new Set(Object.values(SIDE_TITLES).map(fold));
  const main =
    wb.sheet(MAIN_TITLE) ?? wb.sheets.find((s) => !side.has(fold(s.name)));
  if (main === undefined)
    throw cannotKeep("only tabs with the names of a tracker's own lists");
  return main;
}

/**
 * The last row that is a job for the sort: it has a company, a title, a
 * status or an update date. Anything lower, such as a line of totals, never
 * changes place with a job.
 */
function lastJobRow(main: Cell[][]): number {
  const { columns } = mapHeader(main[0] ?? []);
  const at = (row: Cell[], name: "Company" | "Title" | "Status"): string => {
    const i = columns[name];
    return i === undefined ? "" : text(row[i]);
  };
  const updated = columns["Updated on"];
  for (let r = main.length; r >= 2; r--) {
    const row = main[r - 1] ?? [];
    if (
      at(row, "Company") + at(row, "Title") + at(row, "Status") !== "" ||
      (updated !== undefined && toLocalDate(row[updated] ?? null) !== undefined)
    )
      return r;
  }
  return 1;
}

export class TrackerFile {
  readonly main: Sheet;

  private constructor(readonly wb: Workbook) {
    this.main = pickMain(wb);
  }

  /** Reads the file and refuses one that a save could not keep right, now or after more jobs. */
  static async open(bytes: Uint8Array): Promise<TrackerFile> {
    const file = new TrackerFile(await Workbook.open(bytes));
    const { pkg, part } = file.wb;
    const kinds = new Set(
      [...pkg.rels(""), ...pkg.rels(part)].map((r) => r.kind),
    );
    if (kinds.has("vbaProject") || kinds.has("xlMacrosheet"))
      throw cannotKeep("macros");
    if (kinds.has("origin")) throw cannotKeep("a digital signature");
    if (kinds.has("revisionHeaders"))
      throw cannotKeep("the change history of a shared workbook");
    file.moveRows(RowMove.check(file.lastJob(), file.reach()));
    return file;
  }

  get changed(): boolean {
    return this.wb.pkg.dirty;
  }

  save(): Promise<Uint8Array<ArrayBuffer>> {
    return this.wb.save();
  }

  side(tab: SideTab): Sheet | undefined {
    const found = this.wb.sheet(SIDE_TITLES[tab]);
    return found === this.main ? undefined : found;
  }

  /** The document as the ops read it, from the cells as they are now. */
  document(): TrackerDocument {
    const side = (tab: SideTab): Cell[][] => {
      const sheet = this.side(tab);
      return sheet === undefined ? [] : this.wb.table(sheet);
    };
    const main = this.wb.table(this.main);
    return {
      tables: {
        main,
        statuses: side("statuses"),
        settings: side("settings"),
        categories: this.categories(side("categories")),
      },
      rules: [],
      formulas: this.formulaCells(),
      typed: this.typed(main),
    };
  }

  private categories(table: Cell[][]): Cell[][] {
    const sheet = this.side("categories");
    if (sheet === undefined) return table;
    return table.map((row, i) => {
      if (i === 0 || row.length === 0) return row;
      const fill = this.wb.styles.fill(sheet.style(i + 1, COLOR_COLUMN)) ?? "";
      return [row[0] ?? "", fill, ...row.slice(COLOR_COLUMN + 1)];
    });
  }

  private formulaCells(): Set<string> {
    const out = new Set<string>();
    for (const { row, col, el } of this.main.formulas()) {
      out.add(`${row - 1}:${col}`);
      // Every cell an array formula fills is its result.
      const area = parseRange(el.get("ref") ?? "");
      if (el.get("t") !== "array" || area === null) continue;
      for (let r = area.r1; r <= area.r2; r++)
        for (let c = area.c1; c <= area.c2; c++) out.add(`${r - 1}:${c}`);
    }
    return out;
  }

  /** Numbers in the user's own columns, with the text their cells show. */
  private typed(main: Cell[][]): Map<string, string> {
    const out = typedCells(main);
    for (const key of out.keys()) {
      const [r = 0, c = 0] = key.split(":").map(Number);
      const value = main[r]?.[c];
      if (typeof value === "boolean") out.set(key, value ? "TRUE" : "FALSE");
      else if (typeof value === "number")
        out.set(
          key,
          formatNumber(
            value,
            this.wb.styles.formatCode(this.main.style(r + 1, c)),
          ),
        );
    }
    return out;
  }

  private lastJob(): number {
    return lastJobRow(this.wb.table(this.main));
  }

  /** The last row that new jobs fill before one has to move the rows below. Those then move with every job. */
  private reach(): number {
    const main = this.wb.table(this.main);
    const last = lastJobRow(main);
    const isFree = this.freeRows(main[0]?.length ?? 0);
    const taken = this.main.rowNumbers().find((r) => r > last && !isFree(r));
    return taken === undefined ? MAX_ROW : taken - 1;
  }

  private moveRows(move: RowMove): void {
    const refs = new RefMover(this.wb, this.main, move);
    refs.all();
    new SheetMover(this.wb, this.main, refs).all();
  }

  /** Puts the rows in `order` (as `sortOrder` gives it), with everything that belongs to them. */
  sort(order: readonly number[]): void {
    const last = this.lastJob();
    this.moveRows(RowMove.sort(last, order.slice(0, last - 1)));
  }

  /**
   * Adds a job. `order` is the sort order of the document with the new row
   * on top, as `ops.insertRow` returns it, or null when it stays there.
   * Returns the new row's number.
   */
  addRow(
    cells: readonly Cell[],
    order: readonly number[] | null,
    dateColumns: readonly number[],
  ): number {
    const main = this.wb.table(this.main);
    const last = lastJobRow(main);
    const styles = cells.map((_, col) =>
      last >= 2 ? this.main.style(2, col) : undefined,
    );
    // The new job is written under the last one: from row `last + 1` it goes where the order puts it.
    const count = last; // the job rows, the new one included
    const logical = order?.slice(0, count) ?? [...Array(count).keys()];
    const physical = logical.map((i) => (i === 0 ? count - 1 : i - 1));
    const move = RowMove.add(
      last,
      physical,
      !this.freeRows(cells.length)(last + 1),
    );
    this.moveRows(move);
    const row = move.newRow;
    cells.forEach((value, col) => {
      const style = styles[col];
      if (style !== undefined && this.main.style(row, col) === 0 && style !== 0)
        this.main.setStyle(row, col, style);
      if (text(value) !== "") this.writeCell(row, col, value, dateColumns);
    });
    return row;
  }

  /** Tells whether a job can be written into a row: it is empty but for formulas about the row itself, filled down in advance. */
  private freeRows(width: number): (row: number) => boolean {
    const main = this.wb.table(this.main);
    const standard = new Set(Object.values(mapHeader(main[0] ?? []).columns));
    const texts = new Map(this.main.formulas().map((f) => [f.el, f.text]));
    const isOwn = (formula: string, row: number): boolean => {
      let own = true;
      mapFormula(formula, (ref) => {
        if (ref.sheet === null && (ref.r1 !== row || ref.r2 !== row))
          own = own && ref.r1 === ref.r2 && ref.abs1;
        return null;
      });
      return own;
    };
    return (row) => {
      const values = main[row - 1];
      const cells = this.main.cells(row);
      for (let col = 0; col < Math.max(width, values?.length ?? 0); col++) {
        const formula = cells.get(col)?.first("f");
        if (formula === undefined) {
          if (text(values?.[col]) !== "") return false;
        } else if (standard.has(col) || !isOwn(texts.get(formula) ?? "", row))
          return false;
      }
      return true;
    };
  }

  private writeCell(
    row: number,
    col: number,
    value: Cell,
    dateColumns: readonly number[],
  ): void {
    const date = dateColumns.includes(col) ? toLocalDate(value) : undefined;
    this.wb.write(
      this.main,
      row,
      col,
      date === undefined ? String(value ?? "") : localDateToSerial(date),
    );
  }

  /** The edits of an op on the main tab. A link of a cell follows its text. */
  edit(edits: readonly CellEdit[]): void {
    const linkColumn = mapHeader(this.wb.table(this.main)[0] ?? []).columns
      .Link;
    for (const e of edits) {
      const row = e.rowIndex + 1;
      const old = this.main.cell(row, e.columnIndex);
      const before = old === undefined ? "" : text(this.wb.value(old));
      this.writeCell(
        row,
        e.columnIndex,
        e.value,
        e.isDate ? [e.columnIndex] : [],
      );
      this.retarget(row, e.columnIndex, before, e.value.trim(), linkColumn);
    }
  }

  /** A web link on a cell whose text was that link, or in the Link column, gets the new text as its target. */
  private retarget(
    row: number,
    col: number,
    before: string,
    after: string,
    linkColumn: number | undefined,
  ): void {
    const list = this.main.root.first("hyperlinks");
    const { pkg } = this.wb;
    const link = list?.elements().find((h) => {
      const r = parseRange(h.get("ref") ?? "");
      return (
        r !== null &&
        r.r1 === row &&
        r.r2 === row &&
        r.c1 === col &&
        r.c2 === col
      );
    });
    if (list === undefined || link === undefined) return;
    const id = link.getPrefixed("id");
    const rel = pkg.rels(this.main.part).find((r) => r.id === id);
    if (rel === undefined || !rel.external) return;
    const same = (a: string, b: string): boolean =>
      a.replace(/\/$/, "") === b.replace(/\/$/, "");
    if (col !== linkColumn && !same(rel.target, before)) return;
    if (after === before) return;
    if (/^(?:https?|mailto):\S+$/i.test(after)) {
      const type =
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
      const attr = link.attrNames().find((n) => n.endsWith(":id")) as string;
      link.set(attr, pkg.addRel(this.main.part, type, after, true));
    } else {
      list.remove(link);
      if (list.elements().length === 0) this.main.root.remove(list);
    }
    this.main.touch();
    const stillUsed = (
      this.main.root.first("hyperlinks")?.elements() ?? []
    ).some((h: XmlElement) => h.getPrefixed("id") === rel.id);
    if (!stillUsed) pkg.removeRel(this.main.part, rel.id);
  }

  /** Writes each cell of `after` whose text differs from the tab's. */
  writeTable(sheet: Sheet, after: Cell[][]): void {
    const before = this.wb.table(sheet);
    after.forEach((row, r) =>
      row.forEach((value, c) => {
        if (text(value) !== text(before[r]?.[c]))
          this.wb.write(sheet, r + 1, c, String(value ?? ""));
      }),
    );
  }
}
