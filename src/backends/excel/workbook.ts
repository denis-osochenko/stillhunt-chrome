/** One read of the tracker file: its tables, and the changes made to it before it is written back (Excel storage HLD §3). */
import { formattingVersion, headerWidth } from "@/tracker/colors";
import { mapHeader } from "@/tracker/columns";
import { sortOrder } from "@/tracker/sort";
import { parseSettings } from "@/tracker/tabs";
import { TrackerError } from "@/errors";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { JobTab, refuseUnsafe } from "./job-tab";
import { stay } from "./moves";
import { References } from "./references";
import { addJob, lastRow, sortRows, writeCells } from "./rows";
import { removeDropdown, updateColours, updateDropdown } from "./rules";
import { writeSideTabs, writeTable } from "./side-tabs";
import { readDocument, SIDE_TITLES } from "./tables";
import { Book } from "./xlsx/book";
import { Package } from "./xlsx/package";
import { fileError, unreadable } from "./xlsx/problem";

/** The column of the Statuses tab with the Category dropdown, 1-based. */
const CATEGORY_COLUMN = 2;
/** The order the format fixes around the calculation settings of a workbook. */
const AFTER_CALCULATION = [
  "calcPr",
  "oleSize",
  "customWorkbookViews",
  "pivotCaches",
  "smartTagPr",
  "smartTagTypes",
  "webPublishing",
  "fileRecoveryPr",
  "webPublishObjects",
  "extLst",
];

/** Office stores an encrypted workbook inside the container of its older formats, under this name. */
function isProtected(bytes: Uint8Array): boolean {
  if ([0xd0, 0xcf, 0x11, 0xe0].some((b, i) => bytes[i] !== b)) return false;
  const name = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);
  for (let i = bytes.indexOf(0x45); i >= 0; i = bytes.indexOf(0x45, i + 1))
    if (name.every((b, k) => bytes[i + k] === b)) return true;
  return false;
}

/** The order of the job rows; null when they are in order. Blank tabs count as seeded. */
function orderOf(doc: TrackerDocument): number[] | null {
  const { schema } = ops.parseDocument(ops.withSeedTabs(doc));
  return sortOrder(
    doc.tables.main,
    schema.columns,
    schema.labels,
    schema.categories,
  );
}

export class Workbook {
  private tables: TrackerDocument | undefined;

  private constructor(private readonly book: Book) {}

  /** Reads a file. Fails when it cannot be read, or holds what a change would break (Excel storage HLD §2 E3). */
  static async open(bytes: Uint8Array): Promise<Workbook> {
    if (isProtected(bytes)) throw fileError("FilePassword");
    try {
      const book = new Book(await Package.open(bytes));
      refuseUnsafe(book);
      const workbook = new Workbook(book);
      const here = stay(lastRow(workbook.doc));
      new References(book, here).run();
      new JobTab(book, here).run();
      return workbook;
    } catch (e) {
      if (e instanceof TrackerError) throw e;
      console.warn("Could not read the Excel file", e);
      throw unreadable();
    }
  }

  /** A workbook made here. */
  static of(book: Book): Workbook {
    return new Workbook(book);
  }

  /** The tables as they are now. */
  get doc(): TrackerDocument {
    return (this.tables ??= readDocument(this.book));
  }

  get mainTitle(): string {
    return this.book.main.title;
  }

  hasSideTab(tab: keyof typeof SIDE_TITLES): boolean {
    return this.book.sideTab(SIDE_TITLES[tab]) !== undefined;
  }

  /** Whether anything differs from the file that was read. */
  get edited(): boolean {
    return this.book.pkg.edited;
  }

  writeCells(edits: readonly ops.CellEdit[]): void {
    writeCells(this.book, this.doc, edits);
    this.tables = undefined;
  }

  /** Adds the job that `next` holds as its first one. */
  addJob(next: TrackerDocument): void {
    const { columns } = mapHeader(next.tables.main[0] ?? []);
    const dates = ops.DATE_COLUMNS.flatMap((c) => columns[c] ?? []);
    const cells = next.tables.main[1] ?? [];
    addJob(this.book, this.doc, cells, dates, orderOf(next));
    this.tables = undefined;
  }

  /** Brings headers and side tabs to `next`, a changed copy of `doc`. */
  writeTables(next: TrackerDocument): void {
    const { doc, book } = this;
    const newLabels = !this.hasSideTab("statuses");
    writeTable(
      book,
      book.main,
      doc.tables.main.slice(0, 1),
      next.tables.main.slice(0, 1),
    );
    writeSideTabs(book, doc, next);
    this.tables = undefined;
    const statuses = book.sideTab(SIDE_TITLES.statuses);
    const categories = book.sideTab(SIDE_TITLES.categories);
    if (statuses && categories)
      updateDropdown(book, statuses, CATEGORY_COLUMN, categories, newLabels);
  }

  /** Offers the labels in the Status column, or takes the offer away. */
  statusDropdown(offer: boolean): void {
    const { book } = this;
    const status = mapHeader(this.doc.tables.main[0] ?? []).columns.Status;
    const from = book.sideTab(SIDE_TITLES.statuses);
    if (status === undefined || from === undefined) return;
    if (offer) updateDropdown(book, book.main, status + 1, from, true);
    else removeDropdown(book, book.main, status + 1, from);
  }

  /**
   * What every read puts right: missing tabs, colours, our dropdowns, the order of the rows. A dropdown the user took
   * off comes back only with `restore`, or when labels or colours have changed.
   */
  tidy(restore = false): void {
    const { book, doc } = this;
    let next = ops.withSeedTabs(doc);
    const { schema } = ops.parseDocument(next);
    const status = schema.columns.Status;
    const width = headerWidth(doc.tables.main[0] ?? []);
    const before = parseSettings(doc.tables.settings).formattingVersion;
    if (status === undefined) next = ops.ensureSchema(next);
    else next = ops.ensureFormatting(next);
    this.writeTables({
      ...next,
      tables: { ...next.tables, main: doc.tables.main },
    });
    if (status !== undefined) {
      updateColours(book, schema, status, width);
      const stale =
        before !==
        formattingVersion(schema.labels, status, schema.categories, width);
      const from = book.sideTab(SIDE_TITLES.statuses);
      if (schema.statusMode === "single" && from)
        updateDropdown(book, book.main, status + 1, from, restore || stale);
    }
    this.sort();
  }

  /** Puts the job rows in order. */
  sort(): void {
    const order = orderOf(this.doc);
    if (order === null) return;
    sortRows(this.book, lastRow(this.doc), order);
    this.tables = undefined;
  }

  /** The file to write. Formulas are marked to be calculated when it is opened; nothing is calculated here. */
  async bytes(): Promise<Uint8Array> {
    const { pkg, part, tabs } = this.book;
    if (tabs.some((t) => /<(\w+:)?f[\s>/]/.test(pkg.text(t.part) ?? ""))) {
      const root = pkg.edit(part);
      const calc =
        root.first("calcPr") ??
        root.put(root.make("calcPr"), [
          ...root
            .elements()
            .map((e) => e.name)
            .filter((n) => !AFTER_CALCULATION.includes(n)),
          ...AFTER_CALCULATION,
        ]);
      calc.set("fullCalcOnLoad", 1);
    }
    return pkg.bytes();
  }
}
