/** A workbook opened as a tracker: its tabs as the shared table ops see them, and the ops' results written back. */
import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import { typedCells } from "../ops/formula-cells";
import type { CellEdit, TrackerDocument } from "../ops/table-ops";
import { checkCompatible } from "./compatible";
import { moveRows } from "./references";
import { RowMove, SteadyRows } from "./row-move";
import { newSheet } from "./provision";
import { Styles } from "./styles";
import { NS_MAIN, TYPE_STYLES, Workbook, type SheetInfo } from "./workbook";
import { richText, Worksheet } from "./worksheet";
import { XmlElement } from "./xml";

export const STATUSES_TITLE = "Statuses";
export const SETTINGS_TITLE = "Settings";
export const SIDE_TITLES = {
  statuses: STATUSES_TITLE,
  categories: CATEGORIES_TITLE,
  settings: SETTINGS_TITLE,
} as const;
export type SideTab = keyof typeof SIDE_TITLES;

const text = (c: Cell | undefined): string => String(c ?? "").trim();
const isBlankRow = (row: Cell[] | undefined): boolean =>
  (row ?? []).every((c) => text(c) === "");

export class TrackerFile {
  /** The tabs as tables; read again after every change of the file. */
  doc!: TrackerDocument;
  private readonly open = new Map<string, Promise<Worksheet>>();
  private strings: string[] = [];
  private date1904 = false;
  styles!: Styles;
  main!: Worksheet;

  private constructor(readonly book: Workbook) {}

  /** Throws the reason when the file cannot be read, or holds what a save could not keep. */
  static async read(bytes: Uint8Array): Promise<TrackerFile> {
    const book = await Workbook.open(bytes);
    return Workbook.readable(async () => {
      const file = new TrackerFile(book);
      await file.load();
      return file;
    });
  }

  private async load(): Promise<void> {
    const { book } = this;
    const rels = await book.rels(book.main);
    const part = (type: string): string | undefined =>
      rels.find((r) => r.type === type && book.has(r.target))?.target;
    const strings = part("sharedStrings");
    if (strings !== undefined)
      this.strings = (await book.tree(strings)).elements("si").map(richText);
    const flag = (await book.tree(book.main))
      .child("workbookPr")
      ?.get("date1904");
    this.date1904 = flag === "1" || flag === "true";
    const theme = part("theme");
    let styles = part("styles");
    if (styles === undefined) {
      styles = "xl/styles.xml";
      await book.addPart(
        styles,
        TYPE_STYLES,
        "styles",
        new XmlElement("styleSheet", { xmlns: NS_MAIN }),
      );
    }
    const stylesPart = styles;
    this.styles = new Styles(
      await book.tree(stylesPart),
      theme === undefined ? undefined : await book.tree(theme),
      () => book.touch(stylesPart),
    );
    this.main = await this.sheet(book.mainSheet());
    await this.refresh();
    await checkCompatible(
      book,
      this.main,
      this.last,
      Object.values(SIDE_TITLES),
    );
  }

  private sheet(info: { name: string; part: string }): Promise<Worksheet> {
    let sheet = this.open.get(info.part);
    if (sheet === undefined) {
      sheet = this.book
        .tree(info.part)
        .then(
          (root) =>
            new Worksheet(
              info.name,
              info.part,
              root,
              this.strings,
              this.styles,
              this.date1904,
              () => this.book.touch(info.part),
            ),
        );
      this.open.set(info.part, sheet);
    }
    return sheet;
  }

  /** The tab, unless it is missing or is the tracker tab itself. */
  async side(tab: SideTab): Promise<Worksheet | undefined> {
    const info = this.sideInfo(tab);
    return info === undefined ? undefined : this.sheet(info);
  }

  sideInfo(tab: SideTab): SheetInfo | undefined {
    const info = this.book.sheet(SIDE_TITLES[tab]);
    return info?.part === this.main.part ? undefined : info;
  }

  /** The tab's name as the file spells it. */
  sideName(tab: SideTab): string {
    return this.sideInfo(tab)?.name ?? SIDE_TITLES[tab];
  }

  /** Reads the tables again from the tabs. */
  async refresh(): Promise<void> {
    const { cells, formulas, shown } = this.main.table();
    const typed = typedCells(cells);
    for (const key of typed.keys()) {
      const text = shown.get(key);
      if (text !== undefined) typed.set(key, text);
    }
    const table = async (tab: SideTab): Promise<Cell[][]> =>
      (await this.side(tab))?.table().cells ?? [];
    const colors = await this.side("categories");
    const categories = (await table("categories")).map((row, i) => {
      // A category's colour is the fill of its cell, never its text.
      if (i === 0 || isBlankRow(row)) return row;
      const [name = "", , ...rest] = row;
      return [name, colors?.fill(i + 1, 1) ?? "", ...rest];
    });
    this.doc = {
      tables: {
        main: cells,
        statuses: await table("statuses"),
        settings: await table("settings"),
        categories,
      },
      rules: [],
      formulas,
      typed,
      twinKeys: true,
    };
  }

  /** The last row that holds a job (1 when there is none). */
  get last(): number {
    const { main } = this.doc.tables;
    let last = main.length;
    while (last > 1 && isBlankRow(main[last - 1])) last--;
    return Math.max(last, 1);
  }

  get dirty(): boolean {
    return this.book.dirty;
  }

  /** Throws when a later sort could tear apart something that points at the jobs. */
  async checkReferences(): Promise<void> {
    await Workbook.readable(() => this.move(new SteadyRows(this.last)));
  }

  private move(move: RowMove): Promise<void> {
    return moveRows(this.book, this.main, move, (part) =>
      this.sheet(this.book.sheets.find((s) => s.part === part) as SheetInfo),
    );
  }

  /** Writes single cells of the tracker tab. */
  writeCells(edits: readonly CellEdit[]): void {
    for (const e of edits) {
      const row = e.rowIndex + 1;
      if (this.doc.formulas?.has(`${e.rowIndex}:${e.columnIndex}`))
        this.main.expandShared(); // the cell may hold the text others share
      this.main.write(row, e.columnIndex, e.value, e.isDate);
      this.main.dropLink(row, e.columnIndex);
    }
  }

  /** Moves the rows into `order` (as `sortOrder` gives it, counted after the insert), first adding `insert` as a new row. */
  async arrange(order: number[] | null, insert?: Cell[]): Promise<void> {
    const move = new RowMove(this.last, order, insert !== undefined);
    if (move.idle) return;
    await Workbook.readable(() => this.move(move));
    const row = move.inserted;
    if (row === null || insert === undefined) return;
    const { columns } = mapHeader(this.doc.tables.main[0] ?? []);
    const dates = [columns["Added on"], columns["Updated on"]];
    insert.forEach((value, column) =>
      this.main.write(row, column, text(value), dates.includes(column)),
    );
  }

  /** Writes the header cells that differ, in the look of the header beside them. */
  writeHeader(next: Cell[]): void {
    const before = this.doc.tables.main[0] ?? [];
    let beside: string | undefined;
    before.forEach((c, i) => {
      if (text(c) !== "") beside = this.main.cell(1, i)?.get("s") ?? "0";
    });
    next.forEach((c, i) => {
      if (text(c) === text(before[i])) return;
      this.main.write(1, i, text(c));
      const style =
        beside === undefined ? this.styles.header() : Number(beside);
      this.main.restyle(1, i, () => style);
    });
  }

  /** Writes a side tab cell by cell, only where the text changed; adds the tab when it is missing. */
  async writeSide(
    tab: Exclude<SideTab, "categories">,
    next: Cell[][],
  ): Promise<void> {
    const sheet = await this.side(tab);
    if (sheet === undefined) {
      await this.addSide(tab, next);
      return;
    }
    const before = sheet.table().cells;
    next.forEach((row, r) =>
      row.forEach((c, col) => {
        if (text(c) !== text(before[r]?.[col]))
          sheet.write(r + 1, col, text(c));
      }),
    );
  }

  /** Fills a missing or empty Categories tab: names and meanings as text, colours as fills. */
  async seedCategories(): Promise<void> {
    const rows = categoriesNamesTable();
    let sheet = await this.side("categories");
    if (sheet === undefined) sheet = await this.addSide("categories", rows);
    else
      rows.forEach((row, r) =>
        row.forEach((c, col) => sheet?.write(r + 1, col, c)),
      );
    SEED_CATEGORIES.forEach(({ color }, i) => {
      if (color !== null)
        sheet?.restyle(i + 2, 1, (s) => this.styles.withFill(s, color));
    });
  }

  private async addSide(tab: SideTab, rows: Cell[][]): Promise<Worksheet> {
    const info = await this.book.addSheet(
      SIDE_TITLES[tab],
      newSheet(tab, rows[0]?.length ?? 1),
    );
    const sheet = await this.sheet(info);
    rows.forEach((row, r) =>
      row.forEach((c, col) => sheet.write(r + 1, col, text(c))),
    );
    const header = this.styles.header();
    rows[0]?.forEach((_, col) => sheet.restyle(1, col, () => header));
    return sheet;
  }

  async save(): Promise<Uint8Array> {
    for (const sheet of this.open.values()) (await sheet).updateDimension();
    return this.book.save();
  }
}
