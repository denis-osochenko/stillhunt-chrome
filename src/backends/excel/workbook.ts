/** An opened .xlsx: its tabs, strings and styles, and the tracker tables read from them. */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { typedCells } from "../ops/formula-cells";
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";
import { FileError, unsupported } from "./file";
import { formatNumber, isDateFormat } from "./number-format";
import { Package } from "./package";
import { parseArea } from "./refs";
import { richText, Worksheet } from "./sheet";
import { emptyStylesRoot, Styles, themeColours } from "./styles";
import {
  child,
  children,
  element,
  getAttr,
  getRelId,
  prefixOf,
  removeAttr,
  setAttr,
  type XElement,
} from "./xml";

export const MAIN_TITLE = "Tracker";
export const STATUSES_TITLE = "Statuses";
export const SETTINGS_TITLE = "Settings";

const SHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CONTENT = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
export const WORKBOOK_TYPE = `${CONTENT}sheet.main+xml`;
export const SHEET_TYPE = `${CONTENT}worksheet+xml`;
export const STYLES_TYPE = `${CONTENT}styles+xml`;
/** Days between the 1900 and 1904 date systems. */
const SHIFT_1904 = 1462;

export interface SheetEntry {
  name: string;
  /** Part name; a worksheet, or a chart or dialog sheet. */
  path: string;
  worksheet: boolean;
}

export class Workbook {
  private readonly sheetCache = new Map<string, Worksheet>();

  private constructor(
    readonly pkg: Package,
    readonly path: string,
    readonly root: XElement,
    readonly sheets: SheetEntry[],
    readonly strings: string[],
    readonly styles: Styles,
    private readonly stylesPath: string,
    private readonly date1904: boolean,
  ) {}

  static async open(bytes: Uint8Array): Promise<Workbook> {
    return Workbook.load(Package.open(bytes));
  }

  static async load(pkg: Package): Promise<Workbook> {
    const main = (await pkg.rels("")).find((r) => r.type === "officeDocument");
    if (!main) throw new FileError("unreadable");
    const path = main.target;
    const type = await pkg.contentType(path);
    if (type?.includes("macroEnabled")) throw unsupported("macros");
    if (type !== WORKBOOK_TYPE) throw new FileError("unreadable");
    const { root } = await pkg.xml(path);
    // Strict Open XML uses other namespaces, which are not handled.
    if (!root.attrs.some(([, v]) => v === SHEET_NS))
      throw new FileError("unreadable");
    const rels = await pkg.rels(path);
    const list = child(root, "sheets");
    const sheets = (list ? children(list, "sheet") : []).map((el) => {
      const rel = rels.find((r) => r.id === getRelId(el));
      if (!rel || !pkg.has(rel.target)) throw new FileError("unreadable");
      return {
        name: getAttr(el, "name") ?? "",
        path: rel.target,
        worksheet: rel.type === "worksheet",
      };
    });
    const partOf = (kind: string) =>
      rels.find((r) => r.type === kind && pkg.has(r.target))?.target;
    const stringsPath = partOf("sharedStrings");
    const strings = stringsPath
      ? children((await pkg.xml(stringsPath)).root, "si").map(richText)
      : [];
    const themePath = partOf("theme");
    const theme = themePath
      ? themeColours((await pkg.xml(themePath)).root)
      : [];
    let stylesPath = partOf("styles");
    let stylesRoot: XElement;
    if (stylesPath) stylesRoot = (await pkg.xml(stylesPath)).root;
    else {
      stylesPath = `${path.slice(0, path.lastIndexOf("/") + 1)}styles.xml`;
      stylesRoot = emptyStylesRoot();
      pkg.newPart(stylesPath, stylesRoot, STYLES_TYPE);
      await pkg.addRel(path, "styles", stylesPath);
    }
    const properties = child(root, "workbookPr");
    const date1904 = ["1", "true"].includes(
      (properties && getAttr(properties, "date1904")) ?? "",
    );
    const book = new Workbook(
      pkg,
      path,
      root,
      sheets,
      strings,
      new Styles(stylesRoot, theme),
      stylesPath,
      date1904,
    );
    // Every worksheet is parsed now, so later reads are synchronous.
    for (const s of sheets)
      if (s.worksheet) {
        const doc = await pkg.xml(s.path);
        book.sheetCache.set(
          s.path,
          new Worksheet(doc.root, () => pkg.touch(s.path)),
        );
      }
    return book;
  }

  worksheets(): SheetEntry[] {
    return this.sheets.filter((s) => s.worksheet);
  }

  sheet(entry: SheetEntry): Worksheet {
    return this.sheetCache.get(entry.path) as Worksheet;
  }

  /** The tab named Tracker (any case), else the first one. */
  get main(): SheetEntry {
    const found = this.findSheet(MAIN_TITLE) ?? this.worksheets()[0];
    if (!found) throw new FileError("unreadable");
    return found;
  }

  findSheet(name: string): SheetEntry | undefined {
    return this.worksheets().find((s) => fold(s.name) === fold(name));
  }

  /** A side tab; never the main one. */
  side(name: string): SheetEntry | undefined {
    const found = this.findSheet(name);
    return found && found !== this.main ? found : undefined;
  }

  async addSheet(name: string): Promise<SheetEntry> {
    const p = prefixOf(this.root.name);
    const folder = this.path.slice(0, this.path.lastIndexOf("/") + 1);
    let n = 1;
    while (this.pkg.has(`${folder}worksheets/sheet${n}.xml`)) n++;
    const path = `${folder}worksheets/sheet${n}.xml`;
    const root = element("worksheet", { xmlns: SHEET_NS }, [
      element("sheetData"),
    ]);
    this.pkg.newPart(path, root, SHEET_TYPE);
    const relId = await this.pkg.addRel(this.path, "worksheet", path);
    const list = child(this.root, "sheets") as XElement;
    const ids = children(list, "sheet").map((s) =>
      Number(getAttr(s, "sheetId")),
    );
    if (!this.root.attrs.some(([k]) => k === "xmlns:r"))
      setAttr(this.root, "xmlns:r", REL_NS);
    list.children.push(
      element(`${p}sheet`, {
        name,
        sheetId: Math.max(0, ...ids) + 1,
        "r:id": relId,
      }),
    );
    this.pkg.touch(this.path);
    const entry = { name, path, worksheet: true };
    this.sheets.push(entry);
    this.sheetCache.set(path, new Worksheet(root, () => this.pkg.touch(path)));
    return entry;
  }

  definedNames(): XElement[] {
    const list = child(this.root, "definedNames");
    return list ? children(list, "definedName") : [];
  }

  /** A date column's number as a 1900-system serial, and back. */
  toSerial = (stored: number): number =>
    this.date1904 ? stored + SHIFT_1904 : stored;
  fromSerial = (serial: number): number =>
    this.date1904 ? serial - SHIFT_1904 : serial;

  /** Formula cells of a tab as "row:col" (0-based), including every cell of an array formula. */
  formulaCells(entry: SheetEntry): Set<string> {
    const sheet = this.sheet(entry);
    const found = new Set<string>();
    for (const r of sheet.rowNumbers())
      for (const [c, cell] of sheet.cellsOf(r)) {
        const f = child(cell, "f");
        if (!f) continue;
        found.add(`${r - 1}:${c}`);
        const area =
          getAttr(f, "t") === "array"
            ? parseArea(getAttr(f, "ref") ?? "")
            : null;
        if (!area) continue;
        for (let y = area.r1; y <= area.r2; y++)
          for (let x = area.c1; x <= area.c2; x++) found.add(`${y - 1}:${x}`);
      }
    return found;
  }

  /** The values of a tab, row 1 first; trailing blanks dropped. */
  table(entry: SheetEntry | undefined): Cell[][] {
    if (!entry) return [];
    const sheet = this.sheet(entry);
    const out: Cell[][] = [];
    for (const r of sheet.rowNumbers()) {
      const row: Cell[] = [];
      for (const [c, cell] of sheet.cellsOf(r)) {
        const v = sheet.value(cell, this.strings);
        if (v === "") continue;
        while (row.length < c) row.push("");
        row[c] = v;
      }
      if (row.length === 0) continue;
      while (out.length < r - 1) out.push([]);
      out[r - 1] = row;
    }
    return out;
  }

  /** The Categories table with each colour read from the fill of its cell in column B. */
  private categories(): Cell[][] {
    const entry = this.side(CATEGORIES_TITLE);
    const table = this.table(entry);
    if (!entry) return table;
    const sheet = this.sheet(entry);
    for (let i = 1; i < table.length; i++) {
      const row = (table[i] ??= []);
      while (row.length < 2) row.push("");
      const cell = sheet.cell(i + 1, 1);
      row[1] = this.styles.fillOf(sheet.styleOf(cell)) ?? "";
    }
    return table;
  }

  /** The tracker tables, with formula cells and typed user cells marked. */
  document(): TrackerDocument {
    const entry = this.main;
    const main = this.table(entry);
    const converted = new Set<number>();
    if (this.date1904) {
      const { columns } = mapHeader(main[0] ?? []);
      for (const name of DATE_COLUMNS) {
        const c = columns[name];
        if (c === undefined) continue;
        converted.add(c);
        for (const row of main.slice(1)) {
          const v = row[c];
          if (typeof v === "number") row[c] = this.toSerial(v);
        }
      }
    }
    const sheet = this.sheet(entry);
    const typed = typedCells(main);
    for (const key of typed.keys()) {
      const [r, c] = key.split(":").map(Number) as [number, number];
      const cell = sheet.cell(r + 1, c);
      const v = main[r]?.[c];
      if (typeof v === "number") {
        const format = this.styles.formatOf(sheet.styleOf(cell));
        // A date of the user's own column still counts from the file's day 0.
        const counted = isDateFormat(format) && !converted.has(c);
        typed.set(key, formatNumber(counted ? this.toSerial(v) : v, format));
      } else if (typeof v === "boolean") typed.set(key, v ? "TRUE" : "FALSE");
    }
    const formulas = this.formulaCells(entry);
    return {
      tables: {
        main,
        statuses: this.table(this.side(STATUSES_TITLE)),
        settings: this.table(this.side(SETTINGS_TITLE)),
        categories: this.categories(),
      },
      rules: [],
      ...(formulas.size > 0 ? { formulas } : {}),
      ...(typed.size > 0 ? { typed } : {}),
    };
  }

  /** The file's bytes. Excel recalculates every formula when it next opens them. */
  async save(): Promise<Uint8Array> {
    const p = prefixOf(this.root.name);
    let calc = child(this.root, "calcPr");
    if (!calc) {
      calc = element(`${p}calcPr`, { calcId: 191029 });
      const after = [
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
      const at = this.root.children.findIndex(
        (c) => typeof c !== "string" && after.includes(c.name.slice(p.length)),
      );
      this.root.children.splice(
        at < 0 ? this.root.children.length : at,
        0,
        calc,
      );
    }
    setAttr(calc, "fullCalcOnLoad", "1");
    removeAttr(calc, "forceFullCalc");
    this.pkg.touch(this.path);
    // The calculation chain lists formula cells by address; Excel rebuilds it.
    for (const rel of await this.pkg.rels(this.path))
      if (rel.type === "calcChain") {
        await this.pkg.removeRel(this.path, rel.id);
        await this.pkg.remove(rel.target);
      }
    if (this.styles.changed) this.pkg.touch(this.stylesPath);
    for (const s of this.worksheets()) this.sheet(s).updateDimension();
    return this.pkg.save();
  }
}
