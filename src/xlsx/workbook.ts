/** The workbook part: its sheets, defined names, styles and calculation flags. */
import { themeColors } from "./colour";
import { XlsxError } from "./errors";
import { REL_NS, relKind, XlsxPackage, type Rel } from "./package";
import { Worksheet } from "./sheet";
import { richText } from "./strings";
import { Styles } from "./styles";
import {
  attr,
  child,
  createElement,
  elements,
  ensureChild,
  insertInOrder,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

export const MAIN_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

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

export type SheetKind =
  "worksheet" | "chartsheet" | "dialogsheet" | "macrosheet" | "other";

export interface SheetRef {
  name: string;
  path: string;
  kind: SheetKind;
}

export interface DefinedName {
  name: string;
  /** Index of the sheet the name belongs to; absent for the whole workbook. */
  localSheetId?: number;
  hidden: boolean;
  value: string;
  el: XmlElement;
}

const KINDS: Record<string, SheetKind> = {
  worksheet: "worksheet",
  chartsheet: "chartsheet",
  dialogsheet: "dialogsheet",
  xlMacrosheet: "macrosheet",
  xlIntlMacrosheet: "macrosheet",
};

export class Workbook {
  private readonly worksheets = new Map<string, Worksheet>();
  private cachedStyles: Styles | undefined;
  private strings: string[] | undefined;

  private constructor(
    readonly pkg: XlsxPackage,
    readonly path: string,
  ) {}

  static async open(bytes: Uint8Array): Promise<Workbook> {
    const pkg = await XlsxPackage.open(bytes);
    const main = pkg
      .rels("")
      .find((r) => relKind(r.type) === "officeDocument")?.target;
    if (main === undefined || pkg.xml(main).root.local !== "workbook")
      throw new XlsxError("unsupported", "not a workbook");
    return new Workbook(pkg, main);
  }

  get root(): XmlElement {
    return this.pkg.xml(this.path).root;
  }

  private related(kind: string): Rel | undefined {
    return this.pkg.rels(this.path).find((r) => relKind(r.type) === kind);
  }

  get sheets(): SheetRef[] {
    const rels = this.pkg.rels(this.path);
    const sheets = child(this.root, "sheets");
    return (sheets ? elements(sheets, "sheet") : []).map((el) => {
      const id = el.attrs.find(
        (a) => a.name.includes(":") && a.name.endsWith(":id"),
      )?.raw;
      const rel = rels.find((r) => r.id === id);
      if (!rel) throw new XlsxError("corrupt", "a sheet without a part");
      return {
        name: attr(el, "name") ?? "",
        path: rel.target,
        kind: KINDS[relKind(rel.type)] ?? "other",
      };
    });
  }

  worksheet(ref: SheetRef): Worksheet {
    let found = this.worksheets.get(ref.path);
    if (!found) {
      found = new Worksheet(ref.path, this.pkg.xml(ref.path), (i) =>
        this.sharedString(i),
      );
      this.worksheets.set(ref.path, found);
    }
    return found;
  }

  private sharedString(index: number): string {
    if (!this.strings) {
      const rel = this.related("sharedStrings");
      this.strings = rel
        ? elements(this.pkg.xml(rel.target).root, "si").map(richText)
        : [];
    }
    const found = this.strings[index];
    if (found === undefined)
      throw new XlsxError("corrupt", "a missing shared string");
    return found;
  }

  /** A path for a new part next to the workbook. */
  private besides(name: (n: number) => string): string {
    const dir = this.path.slice(0, this.path.lastIndexOf("/") + 1);
    let n = 1;
    while (this.pkg.has(dir + name(n))) n++;
    return dir + name(n);
  }

  /** Adds an empty worksheet after the last sheet. */
  addSheet(name: string): SheetRef {
    const path = this.besides((n) => `worksheets/sheet${n}.xml`);
    this.pkg.add(
      path,
      `${DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetData></sheetData></worksheet>`,
      `${TYPE}.worksheet+xml`,
    );
    const rel = this.pkg.addRel(this.path, "worksheet", path);
    const root = this.root;
    let prefix = [...root.scope].find(([, uri]) => uri === REL_NS)?.[0];
    if (!prefix) {
      prefix = "r";
      setAttr(root, "xmlns:r", REL_NS);
    }
    const sheets = ensureChild(root, "sheets", WORKBOOK_ORDER);
    const ids = elements(sheets).map((el) => Number(attr(el, "sheetId")));
    sheets.children.push(
      createElement(sheets, "sheet", {
        name,
        sheetId: Math.max(0, ...ids) + 1,
        [`${prefix}:id`]: rel,
      }),
    );
    return { name, path, kind: "worksheet" };
  }

  get styles(): Styles {
    if (this.cachedStyles) return this.cachedStyles;
    let rel = this.related("styles")?.target;
    if (rel === undefined) {
      rel = this.besides((n) => (n === 1 ? "styles.xml" : `styles${n}.xml`));
      this.pkg.add(rel, blankStyles(), `${TYPE}.styles+xml`);
      this.pkg.addRel(this.path, "styles", rel);
    }
    const theme = this.related("theme")?.target;
    this.cachedStyles = new Styles(
      this.pkg.xml(rel),
      themeColors(theme === undefined ? undefined : this.pkg.xml(theme)),
    );
    return this.cachedStyles;
  }

  get date1904(): boolean {
    const el = child(this.root, "workbookPr");
    const v = el && attr(el, "date1904");
    return v === "1" || v === "true";
  }

  definedNames(): DefinedName[] {
    const list = child(this.root, "definedNames");
    return (list ? elements(list, "definedName") : []).map((el) => {
      const local = attr(el, "localSheetId");
      return {
        name: attr(el, "name") ?? "",
        ...(local === undefined ? {} : { localSheetId: Number(local) }),
        hidden: attr(el, "hidden") === "1" || attr(el, "hidden") === "true",
        value: textOf(el),
        el,
      };
    });
  }

  setDefinedName(
    name: string,
    localSheetId: number,
    value: string,
    hidden: boolean,
  ): void {
    const found = this.definedNames().find(
      (d) => d.name === name && d.localSheetId === localSheetId,
    );
    if (found) {
      if (found.value !== value) setText(found.el, value);
      return;
    }
    const list = ensureChild(this.root, "definedNames", WORKBOOK_ORDER);
    list.children.push(
      createElement(
        list,
        "definedName",
        { name, localSheetId, ...(hidden ? { hidden: 1 } : {}) },
        value,
      ),
    );
  }

  hasFormulas(): boolean {
    return (
      this.related("calcChain") !== undefined ||
      this.sheets.some(
        (s) =>
          s.kind === "worksheet" &&
          /<(?:\w+:)?f[\s/>]/.test(this.pkg.text(s.path)),
      )
    );
  }

  /** Has the program that opens the file recalculate every formula. */
  requestRecalc(): void {
    if (!this.hasFormulas()) return;
    const chain = this.related("calcChain");
    if (chain) {
      this.pkg.removeRel(this.path, chain.id);
      this.pkg.remove(chain.target);
    }
    let calc = child(this.root, "calcPr");
    if (!calc) {
      calc = createElement(this.root, "calcPr");
      insertInOrder(this.root, calc, WORKBOOK_ORDER);
    }
    setAttr(calc, "fullCalcOnLoad", "1");
  }

  changed(): boolean {
    return this.pkg.changed();
  }

  save(): Promise<Uint8Array> {
    return this.pkg.save();
  }
}

export function blankStyles(): string {
  return (
    `${DECL}<styleSheet xmlns="${MAIN_NS}">` +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>"
  );
}

export const openWorkbook = (bytes: Uint8Array): Promise<Workbook> =>
  Workbook.open(bytes);
