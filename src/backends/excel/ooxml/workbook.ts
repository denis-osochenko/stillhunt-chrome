/** An .xlsx opened for changes that leave the rest as it was (excel LLD §2, §4). */
import { fileProblem, TrackerError } from "@/errors";
import { ensureChild, Parts } from "./parts";
import { Sheet } from "./sheet";
import { Strings } from "./strings";
import { defaultStyles, Styles } from "./styles";
import {
  attr,
  child,
  childrenOf,
  localName,
  make,
  setAttr,
  type XmlElement,
} from "./xml";
import { readZip, writeZip } from "./zip";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIPS_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** The children of CT_Workbook, in the order the schema wants them. */
const ORDER = (
  "fileVersion fileSharing workbookPr workbookProtection bookViews sheets " +
  "functionGroups externalReferences definedNames calcPr oleSize " +
  "customWorkbookViews pivotCaches smartTagPr smartTagTypes webPublishing " +
  "fileRecoveryPr webPublishObjects extLst"
).split(" ");

/** The signature of an OLE compound file: an old .xls, or an encrypted .xlsx. */
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function holds(bytes: Uint8Array, wanted: Uint8Array): boolean {
  const first = wanted[0] as number;
  for (
    let at = bytes.indexOf(first);
    at >= 0;
    at = bytes.indexOf(first, at + 1)
  )
    if (wanted.every((b, i) => bytes[at + i] === b)) return true;
  return false;
}

function utf16(text: string): Uint8Array {
  return new Uint8Array(
    [...text].flatMap((c) => [c.charCodeAt(0), c.charCodeAt(0) >> 8]),
  );
}

/** The `r:id` of an element, whatever the prefix. */
function relationshipId(el: XmlElement): string | undefined {
  const found = el.attrs.find(([name]) => name.endsWith(":id"));
  return found && attr(el, found[0]);
}

export class Workbook {
  readonly parts: Parts;
  readonly path: string;
  readonly styles: Styles;
  private readonly strings: Strings;
  private readonly tabs: Sheet[] = [];

  private constructor(parts: Parts, path: string) {
    this.parts = parts;
    this.path = path;
    this.styles = new Styles(parts, path);
    this.strings = new Strings(parts, path);
    const worksheets = new Map(
      parts.related(path, "worksheet").map((r) => [r.id, r.path]),
    );
    const sheets = child(parts.xml(path).root, "sheets");
    if (!sheets) throw fileProblem("unreadable");
    for (const el of childrenOf(sheets, "sheet")) {
      const target = worksheets.get(relationshipId(el) ?? "");
      // Chart and dialog sheets are not worksheets.
      if (target === undefined) continue;
      if (!parts.has(target)) throw fileProblem("unreadable");
      this.tabs.push(this.sheet(attr(el, "name") ?? "", target));
    }
  }

  private sheet(title: string, path: string): Sheet {
    const { parts, strings, styles } = this;
    return new Sheet(title, path, { parts, strings, styles });
  }

  get sheets(): readonly Sheet[] {
    return this.tabs;
  }

  /** Throws FileProblem `password` or `unreadable`. */
  static async open(bytes: Uint8Array): Promise<Workbook> {
    if (OLE.every((b, i) => bytes[i] === b))
      throw fileProblem(
        holds(bytes, utf16("EncryptedPackage")) ? "password" : "unreadable",
      );
    try {
      const parts = await Parts.load(readZip(bytes));
      const path = parts.related("", "officeDocument")[0]?.path;
      if (path === undefined || localName(parts.xml(path).root) !== "workbook")
        throw fileProblem("unreadable");
      return new Workbook(parts, path);
    } catch (error) {
      if (error instanceof TrackerError) throw error;
      throw fileProblem("unreadable");
    }
  }

  /** No sheets; valid once one is added. */
  static blank(): Workbook {
    const parts = Parts.empty();
    const path = "xl/workbook.xml";
    parts.add(
      path,
      `${TYPE}.sheet.main+xml`,
      `${DECLARATION}<workbook xmlns="${MAIN_NS}" xmlns:r="${RELATIONSHIPS_NS}"><sheets/></workbook>`,
    );
    parts.relate("", "officeDocument", path);
    parts.add("xl/styles.xml", `${TYPE}.styles+xml`, defaultStyles(MAIN_NS));
    parts.relate(path, "styles", "xl/styles.xml");
    return new Workbook(parts, path);
  }

  /** Adds an empty worksheet after the others. */
  addSheet(title: string): Sheet {
    if (!title || title.length > 31 || /[[\]:*?/\\]|^'|'$/.test(title))
      throw new RangeError(`“${title}” cannot be the name of a sheet.`);
    const list = ensureChild(this.parts.xml(this.path).root, "sheets", ORDER);
    const existing = childrenOf(list, "sheet");
    const wanted = title.toLowerCase();
    // A chart sheet of that name is not in `sheets`, and a second would not open.
    if (existing.some((el) => attr(el, "name")?.toLowerCase() === wanted))
      throw fileProblem("unkept", `another kind of sheet named “${title}”`);

    const folder = this.path.slice(0, this.path.lastIndexOf("/") + 1);
    const names = new Set(this.parts.names().map((n) => n.toLowerCase()));
    let n = 1;
    while (names.has(`${folder}worksheets/sheet${n}.xml`.toLowerCase())) n++;
    const path = `${folder}worksheets/sheet${n}.xml`;

    const { root } = this.parts.change(this.path);
    const prefix = root.name.slice(0, root.name.indexOf(":") + 1);
    const ns =
      attr(root, prefix ? `xmlns:${prefix.slice(0, -1)}` : "xmlns") ?? MAIN_NS;
    this.parts.add(
      path,
      `${TYPE}.worksheet+xml`,
      `${DECLARATION}<worksheet xmlns="${ns}"><dimension ref="A1"/><sheetData/></worksheet>`,
    );
    const id = this.parts.relate(this.path, "worksheet", path);
    let r = root.attrs
      .find(
        ([name, raw]) =>
          name.startsWith("xmlns:") && raw.endsWith("/relationships"),
      )?.[0]
      .slice("xmlns:".length);
    if (r === undefined) {
      r = "r";
      setAttr(root, "xmlns:r", RELATIONSHIPS_NS);
    }
    const sheetId =
      Math.max(0, ...existing.map((el) => Number(attr(el, "sheetId")))) + 1;
    list.children.push(
      make(list, "sheet", {
        name: title,
        sheetId: String(sheetId),
        [`${r}:id`]: id,
      }),
    );
    const sheet = this.sheet(title, path);
    this.tabs.push(sheet);
    return sheet;
  }

  /**
   * The file: `calcChain.xml` dropped and the formulas marked to be calculated
   * on opening (excel LLD §4); every part not changed is copied as it was.
   */
  async save(): Promise<Uint8Array> {
    for (const { path } of this.parts.related(this.path, "calcChain"))
      this.parts.remove(path);
    const { root } = this.parts.xml(this.path);
    const calc = child(root, "calcPr");
    if (!calc || attr(calc, "fullCalcOnLoad") !== "1")
      setAttr(
        ensureChild(this.parts.change(this.path).root, "calcPr", ORDER),
        "fullCalcOnLoad",
        "1",
      );
    return writeZip(this.parts.zipEntries());
  }
}
