// A workbook: its tabs, names and parts (excel LLD §3.2). A change is made on
// a copy, which shares what it does not touch.
import { OoxmlPackage } from "./package";
import { Sheet, type SheetContext } from "./sheet";
import { sharedStrings } from "./strings";
import { EMPTY_STYLES, Styles } from "./styles";
import {
  attr,
  child,
  element,
  elements,
  escapeText,
  prefixOf,
  relId,
  serializeDocument,
  setAttr,
  textOf,
  type XmlDocument,
  type XmlElement,
} from "./xml";
import { fileProblem } from "@/errors";

const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const RELATIONSHIPS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const FILTER_NAME = "_xlnm._FilterDatabase";

const WORKBOOK_ORDER = [
  "fileVersion",
  "fileSharing",
  "workbookPr",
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

export interface Tab {
  name: string;
  part: string;
  /** Position among all sheets, which `localSheetId` of a name counts. */
  index: number;
}

export interface DefinedName {
  name: string;
  /** The `index` of the tab it belongs to; undefined for the whole book. */
  localSheet?: number;
  value: string;
}

const FORMULA = /<(?:[\w.-]+:)?f[\s>/]/;

export class Workbook {
  private readonly sheets = new Map<string, Sheet>();
  private styleSheet: Styles | undefined;
  private stringList: readonly string[] | undefined;
  private book: XmlDocument | undefined;
  private tabList: Tab[] | undefined;
  private bookDirty = false;
  /** Tabs of the workbook this is a copy of, ready to be copied when asked for. */
  private parent: ReadonlyMap<string, Sheet> = new Map();

  constructor(
    readonly pkg: OoxmlPackage,
    readonly part: string,
  ) {}

  /** A copy to change. */
  copy(): Workbook {
    this.flush();
    const next = new Workbook(this.pkg.copy(), this.part);
    next.parent = new Map([...this.parent, ...this.sheets]);
    next.stringList = this.stringList;
    return next;
  }

  private doc(): XmlDocument {
    this.book ??= this.pkg.xml(this.part);
    return this.book;
  }

  get root(): XmlElement {
    return this.doc().root;
  }

  /** The worksheets in tab order; chart and dialog sheets are not among them. */
  get tabs(): readonly Tab[] {
    if (!this.tabList) {
      const rels = new Map(
        this.pkg.relationships(this.part).map((r) => [r.id, r]),
      );
      const sheets = child(this.root, "sheets");
      this.tabList = (sheets ? elements(sheets, "sheet") : []).flatMap(
        (s, index) => {
          const rel = rels.get(relId(s) ?? "");
          return rel?.type === "worksheet" && this.pkg.has(rel.target)
            ? [{ name: attr(s, "name") ?? "", part: rel.target, index }]
            : [];
        },
      );
    }
    return this.tabList;
  }

  /** Every sheet's name, chart sheets included: no two may share one. */
  get sheetNames(): string[] {
    const sheets = child(this.root, "sheets");
    return (sheets ? elements(sheets, "sheet") : []).map(
      (s) => attr(s, "name") ?? "",
    );
  }

  tab(name: string): Tab | undefined {
    return this.tabs.find((t) => t.name === name);
  }

  get date1904(): boolean {
    const pr = child(this.root, "workbookPr");
    const value = pr && attr(pr, "date1904");
    return value === "1" || value === "true";
  }

  /** The first part a relationship of this type points to. */
  related(type: string): string | undefined {
    return this.pkg
      .relationships(this.part)
      .find((r) => r.type === type && this.pkg.has(r.target))?.target;
  }

  strings(): readonly string[] {
    if (!this.stringList) {
      const part = this.related("sharedStrings");
      this.stringList = part ? sharedStrings(this.pkg.xml(part).root) : [];
    }
    return this.stringList;
  }

  styles(): Styles {
    if (!this.styleSheet) {
      const part = this.related("styles");
      const theme = this.related("theme");
      this.styleSheet = new Styles(
        part ? this.pkg.text(part) : EMPTY_STYLES,
        theme ? this.pkg.text(theme) : null,
      );
    }
    return this.styleSheet;
  }

  private context(): SheetContext {
    const strings = () => this.strings();
    const styles = () => this.styles();
    return {
      get strings() {
        return strings();
      },
      get styles() {
        return styles();
      },
      date1904: this.date1904,
    };
  }

  sheet(name: string): Sheet {
    let found = this.sheets.get(name);
    if (!found) {
      const tab = this.tab(name);
      if (!tab) throw fileProblem({ reason: "not-readable" });
      found =
        this.parent.get(name)?.copy(this.context()) ??
        Sheet.parse(this.pkg.text(tab.part), this.context());
      this.sheets.set(name, found);
    }
    return found;
  }

  /** A new empty tab after the last one. */
  addTab(name: string): Sheet {
    const folder = this.part.slice(0, this.part.lastIndexOf("/") + 1);
    let n = 1;
    while (this.pkg.has(`${folder}worksheets/sheet${n}.xml`)) n++;
    const part = `${folder}worksheets/sheet${n}.xml`;
    const main = attr(this.root, "xmlns") ?? "";
    const ns =
      main ||
      (attr(this.root, `xmlns:${prefixOf(this.root.name).slice(0, -1)}`) ??
        "http://schemas.openxmlformats.org/spreadsheetml/2006/main");
    this.pkg.add(
      part,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${ns}" xmlns:r="${RELATIONSHIPS}"><sheetData/></worksheet>`,
      `${TYPE}.worksheet+xml`,
    );
    const id = this.pkg.addRelationship(this.part, "worksheet", part);
    const sheets = this.ensure("sheets");
    const ids = elements(sheets, "sheet").map((s) =>
      Number(attr(s, "sheetId")),
    );
    let prefix = /\sxmlns:([\w.-]+)\s*=\s*["'][^"']*\/relationships["']/.exec(
      this.root.open,
    )?.[1];
    const attrs: Record<string, string | number> = {
      name,
      sheetId: Math.max(0, ...ids) + 1,
    };
    if (!prefix) {
      prefix = "r";
      attrs["xmlns:r"] = RELATIONSHIPS;
    }
    attrs[`${prefix}:id`] = id;
    if (sheets.close === "") sheets.close = `</${sheets.name}>`;
    sheets.open = sheets.open.replace(/\s*\/>$/, ">");
    sheets.children.push(element(`${prefixOf(sheets.name)}sheet`, attrs));
    this.bookDirty = true;
    this.tabList = undefined;
    return this.sheet(name);
  }

  private ensure(name: string): XmlElement {
    const root = this.root;
    let found = child(root, name);
    if (!found) {
      found = element(`${prefixOf(root.name)}${name}`);
      const own = WORKBOOK_ORDER.indexOf(name);
      const at = root.children.findIndex(
        (c) =>
          typeof c !== "string" &&
          WORKBOOK_ORDER.indexOf(c.name.slice(prefixOf(c.name).length)) > own,
      );
      root.children.splice(at < 0 ? root.children.length : at, 0, found);
    }
    return found;
  }

  private nameElements(): XmlElement[] {
    const list = child(this.root, "definedNames");
    return list ? elements(list, "definedName") : [];
  }

  definedNames(): DefinedName[] {
    return this.nameElements().map((n) => {
      const local = attr(n, "localSheetId");
      const out: DefinedName = {
        name: attr(n, "name") ?? "",
        value: textOf(n),
      };
      if (local !== undefined) out.localSheet = Number(local);
      return out;
    });
  }

  /** Changes the value of the `at`th defined name. */
  setNameValue(at: number, value: string): void {
    const found = this.nameElements()[at] as XmlElement;
    found.children = [escapeText(value)];
    this.bookDirty = true;
  }

  /** The hidden name that says which cells a tab's filter covers. */
  setFilterName(tab: Tab, value: string): void {
    const at = this.definedNames().findIndex(
      (n) => n.name === FILTER_NAME && n.localSheet === tab.index,
    );
    if (at >= 0) {
      if (this.definedNames()[at]?.value !== value)
        this.setNameValue(at, value);
      return;
    }
    const list = this.ensure("definedNames");
    if (list.close === "") list.close = `</${list.name}>`;
    list.open = list.open.replace(/\s*\/>$/, ">");
    list.children.push(
      element(
        `${prefixOf(list.name)}definedName`,
        { name: FILTER_NAME, localSheetId: tab.index, hidden: 1 },
        [escapeText(value)],
      ),
    );
    this.bookDirty = true;
  }

  /** Puts the changed tabs, styles and book back into the package. */
  private flush(): void {
    for (const [name, sheet] of this.sheets) {
      if (!sheet.dirty) continue;
      this.pkg.set((this.tab(name) as Tab).part, sheet.toXml());
      sheet.dirty = false;
    }
    if (this.styleSheet?.dirty) {
      let part = this.related("styles");
      if (!part) {
        part = `${this.part.slice(0, this.part.lastIndexOf("/") + 1)}styles.xml`;
        this.pkg.add(part, EMPTY_STYLES, `${TYPE}.styles+xml`);
        this.pkg.addRelationship(this.part, "styles", part);
      }
      this.pkg.set(part, this.styleSheet.toXml());
      this.styleSheet.dirty = false;
    }
    if (this.bookDirty) {
      this.pkg.set(this.part, serializeDocument(this.doc()));
      this.bookDirty = false;
    }
  }

  /**
   * We do not calculate (excel HLD §5.2): a saved workbook with formulas is
   * marked for a full recalculation, and loses its calculation chain.
   */
  private markForRecalculation(): void {
    const chain = this.related("calcChain");
    if (chain) this.pkg.remove(chain);
    const formulas = this.tabs.some((t) => FORMULA.test(this.pkg.text(t.part)));
    if (!formulas) return;
    const calc = child(this.root, "calcPr");
    if (calc && attr(calc, "fullCalcOnLoad") === "1") return;
    const made = calc ?? this.ensure("calcPr");
    setAttr(made, "fullCalcOnLoad", 1);
    this.pkg.set(this.part, serializeDocument(this.doc()));
  }

  async toBytes(): Promise<Uint8Array> {
    this.flush();
    if (this.pkg.changed) this.markForRecalculation();
    return this.pkg.toBytes();
  }
}

export async function openWorkbook(bytes: Uint8Array): Promise<Workbook> {
  const pkg = await OoxmlPackage.open(bytes);
  const part = pkg.officeDocument();
  const book = new Workbook(pkg, part);
  if (book.tabs.length === 0) throw fileProblem({ reason: "not-readable" });
  return book;
}
