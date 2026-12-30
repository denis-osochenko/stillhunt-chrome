/** A tracker file opened from bytes: its document, and changes written into its parts (excel LLD §3.2). */
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import type { CellEdit, TrackerDocument } from "../ops/table-ops";
import { DATE_COLUMNS } from "../ops/table-ops";
import { mapHeader } from "@/tracker/columns";
import { tableDiff } from "../ops/table-diff";
import {
  findTab,
  pickMain,
  SIDE_TABS,
  SIDE_TITLES,
  sideTabs,
  type SideTab,
} from "../ops/tabs";
import { cellXml, type CellValue } from "./ooxml/cells";
import { isDateFormat } from "./ooxml/number-format";
import { RowMover } from "./ooxml/move-parts";
import { unsupported } from "./ooxml/error";
import { expandShared } from "./ooxml/move-sheet";
import { Package } from "./ooxml/package";
import { cellRef, parseArea } from "./ooxml/refs";
import { RowMap } from "./ooxml/row-map";
import { totalsBelow } from "./ooxml/totals";
import { Workbook } from "./ooxml/workbook";
import type { Worksheet } from "./ooxml/worksheet";
import { blankTab, HEADER_FILL } from "./new-tab";
import { DAYS_1904, readTracker } from "./read-tracker";

export const DATE_FORMAT = "yyyy-mm-dd";

/** What one operation changes, in the rows as read. Tidying is not part of it. */
export interface Plan {
  edits?: readonly CellEdit[];
  /** One job; it becomes the last data row and is then sorted into place. */
  newRow?: readonly Cell[];
  /** The whole header row after columns were added. */
  header?: readonly Cell[];
  /** New side tables; only cells whose text differs are written, a missing tab is added. */
  sides?: Partial<Record<SideTab, Cell[][]>>;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();
const isLocalDate = (v: Cell): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export interface TabRef {
  title: string;
  path: string;
}

export class Book {
  private docCache: TrackerDocument | undefined;
  private readonly now: Date;

  private constructor(
    readonly wb: Workbook,
    now: Date,
  ) {
    this.now = now;
  }

  static async open(bytes: Uint8Array, now = new Date()): Promise<Book> {
    return new Book(new Workbook(await Package.open(bytes)), now);
  }

  /** The worksheets; chart sheets hold no tables. */
  private get worksheets(): TabRef[] {
    return this.wb.tabs.filter((t): t is TabRef => t.path !== null);
  }

  get main(): TabRef {
    // A workbook has at least one worksheet: `Workbook` refuses any other.
    return pickMain(this.worksheets) as TabRef;
  }

  get sides(): Partial<Record<SideTab, TabRef>> {
    const all = this.worksheets;
    return sideTabs(all, pickMain(all) as TabRef);
  }

  /**
   * Refuses a file where a side tab's name belongs to the job list or to a tab that is no worksheet:
   * the side tab would be added under a name that exists.
   */
  checkSideNames(): void {
    const { sides } = this;
    for (const tab of SIDE_TABS) {
      const title = SIDE_TITLES[tab];
      const taken =
        sides[tab] === undefined ? findTab(this.wb.tabs, title) : undefined;
      if (taken === undefined) continue;
      const kind = taken.path === null ? "a chart or dialog" : "a job list";
      throw unsupported(`${kind} in a tab named “${title}”`);
    }
  }

  get mainSheet(): Worksheet {
    return this.wb.sheet(this.main.path);
  }

  get doc(): TrackerDocument {
    const found = this.sides;
    const paths: Partial<Record<SideTab, string>> = {};
    for (const tab of SIDE_TABS) {
      const side = found[tab];
      if (side) paths[tab] = side.path;
    }
    return (this.docCache ??= readTracker(this.wb, this.main.path, paths));
  }

  /** The last row with a job; 1 when there is none. */
  get lastRow(): number {
    return Math.max(1, this.doc.tables.main.length);
  }

  /** Whether totals stand below the jobs; an added job pushes them down. */
  get totals(): boolean {
    return totalsBelow(this.mainSheet, this.lastRow, this.main.title);
  }

  get changed(): boolean {
    return this.wb.changed;
  }

  /** Runs a change of the parts; the document is read anew afterwards. */
  edit(change: () => void): void {
    // Every step of a change reads the rows as they were before it.
    this.docCache = this.doc;
    change();
    this.docCache = undefined;
  }

  apply(plan: Plan): void {
    this.edit(() => {
      if (plan.header) this.writeHeader(plan.header);
      if (plan.edits?.length) this.writeEdits(plan.edits);
      if (plan.newRow) this.addJob(plan.newRow);
      for (const tab of SIDE_TABS) {
        const table = plan.sides?.[tab];
        if (table) this.writeSide(tab, table);
      }
    });
  }

  /** Sorts by `order` (src/tracker/sort.ts) through the row map. */
  move(order: readonly number[]): void {
    this.edit(() => this.moveRows(order));
  }

  private moveRows(order: readonly (number | "new")[]): void {
    const map = new RowMap(this.lastRow, order, this.totals);
    new RowMover(this.wb, this.main, map).run();
  }

  async bytes(): Promise<Uint8Array> {
    this.wb.commit();
    return this.wb.pkg.bytes(this.now);
  }

  // ---- cells ----

  private setCell(
    sheet: Worksheet,
    row: number,
    col: number,
    style: number,
    value: CellValue,
  ): void {
    sheet.setCell(
      row,
      col,
      cellXml(sheet.prefix, cellRef(row, col), style, value),
    );
  }

  /** A date as the serial number of this workbook, in a cell that shows a date. */
  private setDate(
    sheet: Worksheet,
    row: number,
    col: number,
    style: number,
    value: string,
  ): void {
    const { styles, date1904 } = this.wb;
    const dated = isDateFormat(styles.numberFormat(style))
      ? style
      : styles.withNumberFormat(style, DATE_FORMAT);
    const serial = localDateToSerial(value) - (date1904 ? DAYS_1904 : 0);
    this.setCell(sheet, row, col, dated, serial);
  }

  private writeHeader(header: readonly Cell[]): void {
    const sheet = this.mainSheet;
    const present = this.doc.tables.main[0] ?? [];
    header.forEach((value, i) => {
      if (text(value) === text(present[i])) return;
      const style =
        present.length === 0
          ? this.wb.styles.headerStyle(HEADER_FILL)
          : sheet.styleAt(1, present.length);
      this.setCell(sheet, 1, i + 1, style, value);
    });
  }

  private writeEdits(edits: readonly CellEdit[]): void {
    const sheet = this.mainSheet;
    for (const e of edits) {
      const [row, col] = [e.rowIndex + 1, e.columnIndex + 1];
      if (sheet.cell(row, col)?.child("f")?.attr("t") === "shared")
        expandShared(sheet);
      this.dropLink(row, col, text(this.doc.tables.main[row - 1]?.[col - 1]));
      const style = sheet.styleAt(row, col);
      if (e.isDate && isLocalDate(e.value))
        this.setDate(sheet, row, col, style, e.value);
      else this.setCell(sheet, row, col, style, e.value);
    }
  }

  /** A link whose address was the cell's text goes with that text; any other link stays. */
  private dropLink(row: number, col: number, old: string): void {
    const sheet = this.mainSheet;
    const block = sheet.frame.child("hyperlinks");
    if (block === undefined || old === "") return;
    const same = (address: string | undefined): boolean =>
      address?.replace(/\/$/, "") === old.replace(/\/$/, "");
    const rels = this.wb.pkg.rels(this.main.path);
    const gone = block.children.filter((h) => {
      const area = parseArea(h.attr("ref") ?? "");
      if (
        area?.top !== row ||
        area.bottom !== row ||
        area.left !== col ||
        area.right !== col
      )
        return false;
      const id = h.nsAttr("id");
      return id === undefined
        ? same(h.attr("location"))
        : same(rels.find((r) => r.id === id)?.target);
    });
    if (gone.length === 0) return;
    sheet.remove(gone.length === block.children.length ? [block] : gone);
  }

  /** The job goes below the last one, with the styles of the first job as Google gives an inserted row. */
  private addJob(cells: readonly Cell[]): void {
    const last = this.lastRow;
    const row = last + 1;
    const dates = this.dateColumns();
    this.moveRows([...Array.from({ length: last - 1 }, (_, i) => i), "new"]);
    const sheet = this.mainSheet;
    cells.forEach((value, i) => {
      const col = i + 1;
      const present = sheet.cell(row, col);
      // Formulas filled down below the last job are there for the next one.
      if (text(value) === "" && present?.child("f")) return;
      const style = last > 1 ? sheet.styleAt(2, col) : sheet.styleAt(row, col);
      if (text(value) === "") {
        if (style > 0 || present) this.setCell(sheet, row, col, style, "");
      } else if (dates.includes(i) && isLocalDate(value))
        this.setDate(sheet, row, col, style, value);
      else this.setCell(sheet, row, col, style, value);
    });
  }

  private dateColumns(): (number | undefined)[] {
    const { columns } = mapHeader(this.doc.tables.main[0] ?? []);
    return DATE_COLUMNS.map((c) => columns[c]);
  }

  // ---- side tabs ----

  private writeSide(tab: SideTab, table: Cell[][]): void {
    const { styles } = this.wb;
    const found = this.sides[tab];
    const sheet = found
      ? this.wb.sheet(found.path)
      : this.wb.addSheet(SIDE_TITLES[tab], blankTab(table[0]?.length ?? 1));
    const before = found ? this.doc.tables[tab] : [];
    for (const d of tableDiff(before, table)) {
      const [row, col] = [d.rowIndex + 1, d.columnIndex + 1];
      const style =
        !found && row === 1
          ? styles.headerStyle(HEADER_FILL)
          : sheet.styleAt(row, col);
      if (tab === "categories" && col === 2 && row > 1) {
        // The colour is the cell's fill, never its text.
        const hex = text(d.value);
        if (hex !== "")
          this.setCell(sheet, row, col, styles.withFill(style, hex), "");
      } else this.setCell(sheet, row, col, style, d.value);
    }
  }
}
