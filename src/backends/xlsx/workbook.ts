// An .xlsx workbook that is edited in place (Excel HLD §2 E2): only the parts someone changes are written anew.
import { fold } from "@/tracker/keys";
import { PackageError, XlsxPackage } from "./package";
import { MAIN_NS, REL_BASE, SharedStrings, XML_HEAD } from "./shared-strings";
import { Sheet } from "./sheet";
import { Styles } from "./styles";
import { attr, child, childrenOf, make, setAttr, type XmlElement } from "./xml";
import { ensureChild, WORKBOOK_ORDER } from "./xml-order";

const WORKBOOK_PART = "/xl/workbook.xml";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Days between the 1900 and the 1904 date systems. */
const DAYS_1904 = 1462;

/** One tab in the workbook's order; a chart sheet has no cells. */
export interface Tab {
  name: string;
  part: string;
  isWorksheet: boolean;
}

export const sameName = (a: string, b: string): boolean => fold(a) === fold(b);

export class Workbook {
  readonly strings: SharedStrings;
  readonly styles: Styles;
  readonly root: XmlElement;
  /** Added to a number of this file to get a 1900 date serial. */
  readonly dateOffset: number;
  private readonly sheets = new Map<string, Sheet>();

  private constructor(
    readonly pkg: XlsxPackage,
    readonly part: string,
  ) {
    this.root = (pkg.xml(part) as { root: XmlElement }).root;
    this.strings = new SharedStrings(pkg, part);
    this.styles = new Styles(pkg, part);
    const pr = child(this.root, "workbookPr");
    this.dateOffset =
      pr && ["1", "true"].includes(attr(pr, "date1904") ?? "") ? DAYS_1904 : 0;
  }

  /** Throws PackageError or XmlError for anything that is not a readable workbook. */
  static async open(bytes: Uint8Array): Promise<Workbook> {
    const pkg = await XlsxPackage.open(bytes);
    const main = pkg.rels("/").find((r) => r.type === "officeDocument");
    const book = new Workbook(pkg, main?.target ?? WORKBOOK_PART);
    // "Strict Open XML": other namespaces throughout, so ours would not fit in.
    if (book.root.attrs.some((a) => a.value.includes("purl.oclc.org/ooxml")))
      throw new PackageError("A Strict Open XML workbook");
    return book;
  }

  /** A workbook without tabs; add at least one before saving. */
  static create(): Workbook {
    const pkg = XlsxPackage.empty();
    pkg.put(
      WORKBOOK_PART,
      `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><bookViews><workbookView/></bookViews><sheets/></workbook>`,
      `${TYPE}sheet.main+xml`,
    );
    pkg.addRel("/", `${REL_BASE}officeDocument`, WORKBOOK_PART);
    return new Workbook(pkg, WORKBOOK_PART);
  }

  tabs(): Tab[] {
    const rels = new Map(this.pkg.rels(this.part).map((r) => [r.id, r]));
    const list = child(this.root, "sheets");
    return (list ? childrenOf(list, "sheet") : []).map((el) => {
      const rel = rels.get(relId(el));
      return {
        name: attr(el, "name") ?? "",
        part: rel?.target ?? "",
        isWorksheet: rel?.type === "worksheet" && this.pkg.has(rel.target),
      };
    });
  }

  sheet(tab: Tab): Sheet {
    let sheet = this.sheets.get(tab.part);
    if (sheet === undefined) {
      sheet = new Sheet(this, tab.name, tab.part);
      this.sheets.set(tab.part, sheet);
    }
    return sheet;
  }

  /** A new last tab with a frozen first row. */
  addSheet(name: string): Sheet {
    let n = 1;
    while (this.pkg.has(`/xl/worksheets/sheet${n}.xml`)) n++;
    const part = `/xl/worksheets/sheet${n}.xml`;
    this.pkg.put(
      part,
      `${XML_HEAD}<worksheet xmlns="${MAIN_NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetData/></worksheet>`,
      `${TYPE}worksheet+xml`,
    );
    const list = ensureChild(this.root, "sheets", WORKBOOK_ORDER);
    const ids = childrenOf(list, "sheet").map((s) =>
      Number(attr(s, "sheetId")),
    );
    // The prefix of the relationships namespace is the file's choice.
    const prefix =
      this.root.attrs
        .find(
          (a) => a.name.startsWith("xmlns:") && /relationships$/.test(a.value),
        )
        ?.name.slice(6) ?? "r";
    if (prefix === "r" && attrExact(this.root, "xmlns:r") === undefined)
      setAttr(this.root, "xmlns:r", REL_NS);
    list.children.push(
      make(list, "sheet", {
        name,
        sheetId: String(Math.max(0, ...ids) + 1),
        [`${prefix}:id`]: this.pkg.addRel(
          this.part,
          `${REL_BASE}worksheet`,
          part,
        ),
      }),
    );
    this.pkg.touch(this.part);
    return this.sheet({ name, part, isWorksheet: true });
  }

  definedNames(): XmlElement[] {
    const el = child(this.root, "definedNames");
    return el ? childrenOf(el, "definedName") : [];
  }

  /** Adds a name of one tab, such as the hidden range of its filter. */
  addSheetName(name: string, sheet: Sheet, formula: string): void {
    const el = ensureChild(this.root, "definedNames", WORKBOOK_ORDER);
    const index = this.tabs().findIndex((t) => t.part === sheet.part);
    el.children.push(
      make(
        el,
        "definedName",
        { name, localSheetId: String(index), hidden: "1" },
        [{ text: formula }],
      ),
    );
    this.pkg.touch(this.part);
  }

  /** Excel recalculates the file when it opens it: we write no results. */
  private requestRecalculation(): void {
    const pr = ensureChild(this.root, "calcPr", WORKBOOK_ORDER);
    if (attr(pr, "fullCalcOnLoad") === "1") return;
    setAttr(pr, "fullCalcOnLoad", "1");
    this.pkg.touch(this.part);
  }

  /** The order Excel last calculated in; it names cells by position and Excel rebuilds it. */
  dropCalcChain(): void {
    const chain = this.pkg
      .rels(this.part)
      .find((r) => r.type === "calcChain" && !r.external);
    if (chain && this.pkg.has(chain.target)) this.pkg.remove(chain.target);
  }

  /** The new file. The workbook stays usable for further changes. */
  save(): Promise<Uint8Array> {
    this.requestRecalculation();
    return this.pkg.save();
  }
}

const attrExact = (el: XmlElement, name: string): string | undefined =>
  el.attrs.find((a) => a.name === name)?.value;

/** `r:id`, whatever the prefix; never the plain `id`. */
export function relId(el: XmlElement): string {
  return el.attrs.find((a) => /^[^:]+:id$/.test(a.name))?.value ?? "";
}
