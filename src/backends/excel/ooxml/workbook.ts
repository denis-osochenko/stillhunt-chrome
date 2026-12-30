/** The workbook part: its tabs, names, styles and strings, and what a changed tab entails. */
import { themeColors } from "./colors";
import { unreadable } from "./error";
import type { Package } from "./package";
import { SharedStrings } from "./strings";
import { EMPTY_STYLES, Styles } from "./styles";
import { appendTo, escape, setAttr, splice, type El } from "./xml";
import { Worksheet } from "./worksheet";

const SHEET_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml";
/** Blocks of the workbook part up to `calcPr`, in schema order. */
const BEFORE_CALC = new Set([
  "fileVersion",
  "fileSharing",
  "workbookPr",
  "workbookProtection",
  "bookViews",
  "sheets",
  "functionGroups",
  "externalReferences",
  "definedNames",
]);

export interface Tab {
  title: string;
  /** Part of the worksheet; null for a chart or dialog sheet. */
  path: string | null;
}

export class Workbook {
  readonly path: string;
  private tabList: Tab[];
  private readonly sheets = new Map<string, Worksheet>();
  private stylesCache?: Styles;
  private stringsCache?: SharedStrings;

  constructor(readonly pkg: Package) {
    this.path = pkg.workbookPath();
    this.tabList = this.readTabs();
  }

  private readTabs(): Tab[] {
    const rels = new Map(this.pkg.rels(this.path).map((r) => [r.id, r]));
    const tabs = (this.root.child("sheets")?.all("sheet") ?? []).map((s) => {
      const rel = rels.get(s.nsAttr("id") ?? "");
      if (rel === undefined || !this.pkg.has(rel.target))
        throw unreadable("a tab without its part");
      return {
        title: s.attr("name") ?? "",
        path: rel.kind === "worksheet" ? rel.target : null,
      };
    });
    if (!tabs.some((t) => t.path !== null)) throw unreadable("no worksheet");
    return tabs;
  }

  get root(): El {
    return this.pkg.xml(this.path);
  }

  /** All tabs in their order, chart sheets too. */
  get tabs(): readonly Tab[] {
    return this.tabList;
  }

  get date1904(): boolean {
    const v = this.root.child("workbookPr")?.attr("date1904");
    return v === "1" || v === "true";
  }

  sheet(path: string): Worksheet {
    let s = this.sheets.get(path);
    if (s === undefined) {
      s = new Worksheet(this.pkg.text(path));
      this.sheets.set(path, s);
    }
    return s;
  }

  private partOf(kind: string): string | undefined {
    const target = this.pkg
      .rels(this.path)
      .find((r) => r.kind === kind)?.target;
    return target !== undefined && this.pkg.has(target) ? target : undefined;
  }

  get styles(): Styles {
    if (this.stylesCache === undefined) {
      const theme = this.partOf("theme");
      const path = this.partOf("styles");
      this.stylesCache = new Styles(
        path === undefined ? EMPTY_STYLES : this.pkg.text(path),
        themeColors(theme === undefined ? undefined : this.pkg.xml(theme)),
      );
    }
    return this.stylesCache;
  }

  get strings(): SharedStrings {
    if (this.stringsCache === undefined) {
      const path = this.partOf("sharedStrings");
      this.stringsCache = new SharedStrings(
        path === undefined ? undefined : this.pkg.xml(path),
      );
    }
    return this.stringsCache;
  }

  /** Adds a tab after the last one. */
  addSheet(title: string, xml: string): Worksheet {
    // Excel calls a workbook with two tabs of one name damaged, whatever their case.
    const name = title.toLowerCase();
    if (this.tabList.some((t) => t.title.toLowerCase() === name))
      throw new Error(`The tab name “${title}” is taken.`);
    const dir = this.path.slice(0, this.path.lastIndexOf("/") + 1);
    const { path, id } = this.pkg.addPart(
      this.path,
      (n) => `${dir}worksheets/sheet${n}.xml`,
      "worksheet",
      `${SHEET_TYPE}.worksheet+xml`,
      xml,
    );
    const list = this.root.child("sheets") as El;
    const ids = list.all("sheet").map((s) => Number(s.attr("sheetId") ?? 0));
    const relPrefix = this.relationshipPrefix();
    const { src } = this.root;
    this.pkg.setText(
      this.path,
      splice(src, [
        appendTo(
          list,
          `<${list.prefix}sheet name="${escape(title)}" sheetId="${Math.max(0, ...ids) + 1}" ${relPrefix}="${id}"/>`,
        ),
      ]),
    );
    this.tabList = this.readTabs();
    return this.sheet(path);
  }

  /** `r:id` with the prefix this file uses, declared on the element when none is. */
  private relationshipPrefix(): string {
    for (const [name, value] of this.root.attrs())
      if (name.startsWith("xmlns:") && value.endsWith("/relationships"))
        return `${name.slice(6)}:id`;
    return `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id`;
  }

  /** Whether anything but the styles changed; a style alone is of no use. */
  get changed(): boolean {
    return this.pkg.changed || [...this.sheets.values()].some((s) => s.changed);
  }

  /** Writes changed tabs and styles into the package; formulas are marked for calculation on opening. */
  commit(): void {
    if (!this.changed) return;
    if (this.stylesCache !== undefined) {
      const path = this.partOf("styles");
      if (path !== undefined) this.pkg.setText(path, this.stylesCache.text);
      else if (this.stylesCache.text !== EMPTY_STYLES) {
        const dir = this.path.slice(0, this.path.lastIndexOf("/") + 1);
        this.pkg.addPart(
          this.path,
          (n) => `${dir}styles${n === 1 ? "" : n}.xml`,
          "styles",
          `${SHEET_TYPE}.styles+xml`,
          this.stylesCache.text,
        );
      }
    }
    for (const [path, sheet] of this.sheets)
      if (sheet.changed) this.pkg.setText(path, sheet.text);
    if ([...this.sheets.values()].some((s) => s.formulasChanged)) {
      const chain = this.partOf("calcChain");
      if (chain !== undefined) this.pkg.dropPart(this.path, chain);
    }
    if (this.pkg.changed && this.hasFormulas()) this.markForCalculation();
  }

  private hasFormulas(): boolean {
    return this.tabList.some(
      ({ path }) =>
        path !== null && /<(?:\w+:)?f[\s>]/.test(this.pkg.text(path)),
    );
  }

  private markForCalculation(): void {
    const calc = this.root.child("calcPr");
    if (calc !== undefined) {
      this.pkg.setText(
        this.path,
        splice(calc.src, [setAttr(calc, "fullCalcOnLoad", "1")]),
      );
      return;
    }
    const next = this.root.children.find((c) => !BEFORE_CALC.has(c.name));
    const xml = `<${this.root.prefix}calcPr fullCalcOnLoad="1"/>`;
    this.pkg.setText(
      this.path,
      splice(this.root.src, [
        next === undefined
          ? appendTo(this.root, xml)
          : { start: next.start, end: next.start, text: xml },
      ]),
    );
  }
}
