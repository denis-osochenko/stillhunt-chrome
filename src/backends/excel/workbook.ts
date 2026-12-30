/** A workbook as tabs with cells: what the tracker reads and the few ways it writes. */
import type { Cell } from "@/tracker/parse";
import { fold } from "@/tracker/keys";
import { localDateToSerial } from "@/tracker/dates";
import { themeColors } from "./ooxml/colors";
import { cannotKeep, unreadable } from "./ooxml/errors";
import { isDateFormat } from "./ooxml/number-format";
import { OFFICE_REL, XlsxPackage } from "./ooxml/package";
import { Sheet } from "./ooxml/sheet";
import { SharedStrings, stringText } from "./ooxml/strings";
import { Styles } from "./ooxml/styles";
import type { XmlElement } from "./ooxml/xml";

export const MAIN_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PART_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.";

const WORKBOOK_ORDER = [
  "fileVersion",
  "fileSharing",
  "workbookPr",
  "AlternateContent",
  "revisionPtr",
  "absPath",
  "workbookProtection",
  "bookViews",
  "sheets",
  "functionGroups",
  "externalReferences",
  "definedNames",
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
/** Days between the 1900 and the 1904 date systems. */
const DAYS_1904 = 1462;
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?/;

export interface DefinedName {
  name: string;
  /** Position in `sheetNames` of the tab it belongs to; absent for the whole workbook. */
  sheet: number | undefined;
  el: XmlElement;
}

export class Workbook {
  readonly sheets: Sheet[] = [];
  /** Titles of all tabs in order, chart tabs too. */
  readonly sheetNames: string[] = [];
  readonly styles: Styles;
  private strings: SharedStrings | undefined;
  private readonly date1904: boolean;
  private readonly tables = new Map<
    Sheet,
    { revision: number; table: Cell[][] }
  >();

  private constructor(
    readonly pkg: XlsxPackage,
    readonly part: string,
    readonly root: XmlElement,
  ) {
    if (root.local !== "workbook" || !this.isTransitional())
      throw unreadable("Not a standard workbook.");
    const rels = new Map(pkg.rels(part).map((r) => [r.id, r]));
    for (const s of root.first("sheets")?.all("sheet") ?? []) {
      const rel = rels.get(s.getPrefixed("id") ?? "");
      const name = s.get("name") ?? "";
      this.sheetNames.push(name);
      if (rel?.kind !== "worksheet") continue;
      this.sheets.push(
        new Sheet(name, rel.target, pkg.xml(rel.target), () =>
          pkg.touch(rel.target),
        ),
      );
    }
    if (this.sheets.length === 0) throw unreadable("There are no tabs.");
    const stylesPart = this.target("styles");
    if (stylesPart === undefined) throw unreadable("There are no styles.");
    const theme = this.target("theme");
    this.styles = new Styles(
      pkg.xml(stylesPart),
      themeColors(theme === undefined ? undefined : pkg.find(theme)),
      () => pkg.touch(stylesPart),
    );
    this.date1904 = root.first("workbookPr")?.flag("date1904") ?? false;
  }

  static async open(bytes: Uint8Array): Promise<Workbook> {
    const pkg = await XlsxPackage.open(bytes);
    const part = pkg.workbookPart();
    return new Workbook(pkg, part, pkg.xml(part));
  }

  /** The "Strict" flavour of the format uses other names for everything. */
  private isTransitional(): boolean {
    const p = this.root.prefix;
    return (
      this.root.get(p === "" ? "xmlns" : `xmlns:${p.slice(0, -1)}`) === MAIN_NS
    );
  }

  private target(kind: string): string | undefined {
    const rel = this.pkg.rels(this.part).find((r) => r.kind === kind);
    return rel !== undefined && this.pkg.has(rel.target)
      ? rel.target
      : undefined;
  }

  touch(): void {
    this.pkg.touch(this.part);
  }

  insert(el: XmlElement): XmlElement {
    this.touch();
    return this.root.insertInOrder(el, WORKBOOK_ORDER);
  }

  sheet(title: string): Sheet | undefined {
    return this.sheets.find((s) => fold(s.name) === fold(title));
  }

  names(): DefinedName[] {
    return (this.root.first("definedNames")?.all("definedName") ?? []).map(
      (el) => ({
        name: el.get("name") ?? "",
        sheet: el.int("localSheetId"),
        el,
      }),
    );
  }

  /** The shared strings, or undefined when the file has none. */
  private sharedStrings(): SharedStrings | undefined {
    if (this.strings === undefined) {
      const part = this.target("sharedStrings");
      if (part === undefined) return undefined;
      this.strings = new SharedStrings(this.pkg.xml(part), () =>
        this.pkg.touch(part),
      );
    }
    return this.strings;
  }

  private addString(text: string): number {
    if (this.sharedStrings() === undefined)
      this.addPart("sharedStrings.xml", "sharedStrings", "sst");
    return (this.sharedStrings() as SharedStrings).add(text);
  }

  /** Adds a part to the workbook's folder; returns its name and its relationship's id. */
  private addPart(
    file: string,
    kind: string,
    root: string,
    body = "",
  ): { part: string; id: string } {
    const folder = this.part.slice(0, this.part.lastIndexOf("/") + 1);
    const part = folder + file;
    this.pkg.addPart(
      part,
      `${PART_TYPE}${kind}+xml`,
      `<${root} xmlns="${MAIN_NS}">${body}</${root}>`,
    );
    return {
      part,
      id: this.pkg.addRel(this.part, `${OFFICE_REL}/${kind}`, file),
    };
  }

  /** The value of a cell; an error shows as its text, a date is a serial number. */
  value(c: XmlElement): Cell {
    const v = c.first("v");
    switch (c.get("t")) {
      case "s":
        return v === undefined
          ? ""
          : (this.sharedStrings()?.get(Number(v.text())) ?? "");
      case "inlineStr": {
        const is = c.first("is");
        return is === undefined ? "" : stringText(is);
      }
      case "str":
      case "e":
        return v?.text() ?? "";
      case "b":
        return v === undefined ? "" : v.text() === "1";
      case "d": {
        const m = ISO_DATE.exec(v?.text() ?? "");
        if (m === null) return v?.text() ?? "";
        const [h = 0, min = 0, s = 0] = m.slice(2).map((x) => Number(x || 0));
        return (
          localDateToSerial(m[1] as string) + (h * 3600 + min * 60 + s) / 86_400
        );
      }
      default: {
        const text = v?.text().trim() ?? "";
        const n = Number(text);
        if (text === "" || !Number.isFinite(n)) return text;
        return this.date1904 &&
          isDateFormat(this.styles.formatCode(c.int("s") ?? 0))
          ? n + DAYS_1904
          : n;
      }
    }
  }

  /** The values of a tab from its first row; blank cells are "", trailing ones are left out. Not to be changed by the caller. */
  table(sheet: Sheet): Cell[][] {
    const known = this.tables.get(sheet);
    if (known?.revision === sheet.revision) return known.table;
    const table = this.readTable(sheet);
    this.tables.set(sheet, { revision: sheet.revision, table });
    return table;
  }

  private readTable(sheet: Sheet): Cell[][] {
    const out: Cell[][] = [];
    for (const row of sheet.rowNumbers()) {
      const cells: Cell[] = [];
      for (const [col, c] of sheet.cells(row)) {
        const v = this.value(c);
        if (v === "") continue;
        while (cells.length < col) cells.push("");
        cells[col] = v;
      }
      if (cells.length === 0) continue;
      while (out.length < row - 1) out.push([]);
      out[row - 1] = cells;
    }
    return out;
  }

  /** Writes text, or a serial number that shows as a date; the cell keeps its format otherwise. */
  write(sheet: Sheet, row: number, col: number, value: string | number): void {
    const empty = value === "";
    if (empty && sheet.cell(row, col) === undefined) return;
    const c = sheet.ensureCell(row, col);
    sheet.unshare(c);
    for (const name of ["t", "cm", "vm"]) c.unset(name);
    c.children = [];
    sheet.touch();
    if (empty) return;
    if (typeof value === "number") {
      c.set("s", this.styles.asDate(c.int("s") ?? 0));
      c.add(c.make("v")).setText(
        String(this.date1904 ? value - DAYS_1904 : value),
      );
      return;
    }
    c.set("t", "s");
    c.add(c.make("v")).setText(String(this.addString(value)));
  }

  /** Adds an empty tab at the end. */
  addSheet(title: string): Sheet {
    if (this.sheetNames.some((n) => fold(n) === fold(title)))
      throw cannotKeep(`a chart tab named “${title}”`);
    let n = this.sheetNames.length + 1;
    const folder = this.part.slice(0, this.part.lastIndexOf("/") + 1);
    while (this.pkg.has(`${folder}worksheets/sheet${n}.xml`)) n++;
    const { part, id } = this.addPart(
      `worksheets/sheet${n}.xml`,
      "worksheet",
      "worksheet",
      '<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetData/>',
    );
    const list = this.root.first("sheets") as XmlElement;
    const ids = list.elements().map((s) => s.int("sheetId") ?? 0);
    const el = list.make("sheet", {
      name: title,
      sheetId: Math.max(0, ...ids) + 1,
    });
    el.set(`${this.relPrefix(list)}:id`, id);
    list.add(el);
    this.touch();
    this.sheetNames.push(title);
    const sheet = new Sheet(title, part, this.pkg.xml(part), () =>
      this.pkg.touch(part),
    );
    this.sheets.push(sheet);
    return sheet;
  }

  /** The prefix of the relationships namespace, declared on the root when it is not. */
  private relPrefix(list: XmlElement): string {
    for (const el of [this.root, list])
      for (const name of el.attrNames())
        if (name.startsWith("xmlns:") && el.get(name) === OFFICE_REL)
          return name.slice(6);
    this.root.set("xmlns:r", OFFICE_REL);
    return "r";
  }

  private hasFormulas(): boolean {
    return this.sheets.some((s) =>
      s
        .rowNumbers()
        .some((r) =>
          [...s.cells(r).values()].some((c) => c.first("f") !== undefined),
        ),
    );
  }

  /**
   * The new file. The calculation order is dropped (it lists cells that may
   * have moved; Excel builds it again) and formulas are marked to be worked
   * out when the file is opened.
   */
  async save(): Promise<Uint8Array<ArrayBuffer>> {
    for (const s of this.sheets)
      if (this.pkg.isChanged(s.part)) s.updateDimension();
    for (const rel of this.pkg.rels(this.part))
      if (rel.kind === "calcChain" || rel.kind === "volatileDependencies") {
        this.pkg.removeRel(this.part, rel.id);
        this.pkg.removePart(rel.target);
      }
    if (this.hasFormulas()) {
      const calc =
        this.root.first("calcPr") ?? this.insert(this.root.make("calcPr"));
      if (!calc.flag("fullCalcOnLoad")) {
        calc.set("fullCalcOnLoad", 1);
        this.touch();
      }
    }
    return this.pkg.save();
  }
}
