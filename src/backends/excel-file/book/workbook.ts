/**
 * A workbook opened for reading and editing its sheets (excel HLD §4, §5.1).
 * Opening maps the container and XML errors to the file errors the user sees;
 * a file with a feature a save would change is refused up front.
 */
import { Package } from "../container/package";
import { ZipError } from "../container/zip";
import {
  XmlError,
  attr,
  child as childOf,
  childrenOf,
  element,
  localName,
  prefixOf,
  serializeXml,
  setAttr,
  type XmlElement,
} from "../container/xml";
import { fileError, unsupported } from "../errors";
import { readSharedStrings } from "./cells";
import { Styles } from "./styles";
import { Sheet, ensureIn } from "./sheet";

/** Order of the children of a workbook (ECMA-376 §18.2.27). */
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
const DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN_TYPE_END = "sheet.main+xml";
const WORKSHEET_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const WORKSHEET_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** One tab of the workbook: a worksheet, or a chart or dialog sheet we only name. */
interface Tab {
  title: string;
  part: string;
  sheet?: Sheet;
}

/**
 * The calculation chain of the workbook, when its part exists. Excel rebuilds the
 * chain, but a chain that names a cell which no longer holds a formula makes it
 * offer a repair (excel HLD §4.1).
 */
export function calcChainOf(pkg: Package, part: string) {
  const calc = pkg
    .rels(part)
    .find((r) => !r.external && lastSegment(r.type) === "calcChain");
  return calc && pkg.has(calc.target) ? calc : undefined;
}

/** Drops the calculation chain with its relationship, when the workbook has one. */
export function dropCalcChain(pkg: Package, part: string): void {
  const calc = calcChainOf(pkg, part);
  if (!calc) return;
  pkg.removeRel(part, calc.id);
  pkg.remove(calc.target);
}

function lastSegment(type: string): string {
  return type.slice(type.lastIndexOf("/") + 1);
}

function dirOf(name: string): string {
  return name.slice(0, name.lastIndexOf("/") + 1);
}

function intAttr(el: XmlElement, name: string): number | undefined {
  const v = attr(el, name);
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined;
}

/** The raw name of the relationship-id attribute of a `sheet` element (`r:id`, whatever its prefix). */
function relIdName(el: XmlElement): string | undefined {
  return el.attrs.find(([n]) => localName(n) === "id")?.[0];
}

/** Whether the bytes contain every byte of `needle`. */
function containsBytes(hay: Uint8Array, needle: Uint8Array): boolean {
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let j = 0;
    while (j < needle.length && hay[i + j] === needle[j]) j++;
    if (j === needle.length) return true;
  }
  return false;
}

/** A name as the compound file stores it: UTF-16LE. */
function utf16Name(name: string): Uint8Array {
  const out = new Uint8Array(name.length * 2);
  for (let i = 0; i < name.length; i++) out[i * 2] = name.charCodeAt(i);
  return out;
}

/** The error for a compound (OLE) file: an encrypted workbook, or an old .xls (excel HLD §5.1). */
function oleError(bytes: Uint8Array): Error {
  if (containsBytes(bytes, utf16Name("EncryptedPackage")))
    return fileError("FileProtected");
  if (
    containsBytes(bytes, utf16Name("Workbook")) ||
    containsBytes(bytes, utf16Name("Book"))
  )
    return fileError("FileUnreadable");
  return fileError("FileProtected");
}

export class Workbook {
  readonly pkg: Package;
  /** The main part, e.g. `xl/workbook.xml`. */
  readonly part: string;
  readonly date1904: boolean;
  readonly styles: Styles;
  private readonly shared: string[];
  private readonly tabs: Tab[];

  private constructor(
    pkg: Package,
    part: string,
    date1904: boolean,
    styles: Styles,
    shared: string[],
    tabs: Tab[],
  ) {
    this.pkg = pkg;
    this.part = part;
    this.date1904 = date1904;
    this.styles = styles;
    this.shared = shared;
    this.tabs = tabs;
  }

  static async open(bytes: Uint8Array): Promise<Workbook> {
    const signature = OLE_SIGNATURE.every((b, i) => bytes[i] === b);
    if (signature) throw oleError(bytes);
    try {
      return await Workbook.load(bytes);
    } catch (e) {
      if (e instanceof ZipError)
        throw fileError(e.encrypted ? "FileProtected" : "FileUnreadable");
      if (e instanceof XmlError) throw fileError("FileUnreadable");
      throw e;
    }
  }

  private static async load(bytes: Uint8Array): Promise<Workbook> {
    const pkg = await Package.open(bytes);
    if (pkg.names().some((n) => n.toLowerCase().startsWith("_xmlsignatures/")))
      throw unsupported("a digital signature");

    const rootRel = pkg
      .rels("")
      .find((r) => !r.external && lastSegment(r.type) === "officeDocument");
    if (!rootRel || !pkg.has(rootRel.target)) throw fileError("FileUnreadable");
    const part = rootRel.target;
    if (!(pkg.contentType(part) ?? "").endsWith(MAIN_TYPE_END))
      throw fileError("FileUnreadable");

    const root = pkg.xml(part).root;
    const workbookPr = childOf(root, "workbookPr");
    const date1904 =
      workbookPr !== undefined &&
      ["1", "true"].includes(attr(workbookPr, "date1904") ?? "");

    const rels = pkg.rels(part);
    const sstRel = rels.find(
      (r) => !r.external && lastSegment(r.type) === "sharedStrings",
    );
    const shared =
      sstRel && pkg.has(sstRel.target)
        ? readSharedStrings(pkg.xml(sstRel.target).root)
        : [];
    const styles = new Styles(pkg, part);

    const sheetsEl = childOf(root, "sheets");
    const tabs: Tab[] = [];
    for (const el of sheetsEl ? childrenOf(sheetsEl, "sheet") : []) {
      const title = attr(el, "name") ?? "";
      const idName = relIdName(el);
      const id = idName === undefined ? undefined : attr(el, idName);
      const rel = rels.find((r) => !r.external && r.id === id);
      if (!rel || !pkg.has(rel.target)) throw fileError("FileUnreadable");
      if (lastSegment(rel.type) === "worksheet") {
        tabs.push({
          title,
          part: rel.target,
          sheet: new Sheet(pkg, rel.target, title, shared, () =>
            dropCalcChain(pkg, part),
          ),
        });
      } else {
        tabs.push({ title, part: rel.target });
      }
    }
    if (!tabs.some((t) => t.sheet)) throw fileError("FileUnreadable");
    return new Workbook(pkg, part, date1904, styles, shared, tabs);
  }

  /** The worksheets, in tab order. */
  sheets(): Sheet[] {
    return this.tabs.flatMap((t) => (t.sheet ? [t.sheet] : []));
  }

  /** The titles of every tab, chart sheets included. */
  tabTitles(): string[] {
    return this.tabs.map((t) => t.title);
  }

  /** The tracker tab: the worksheet titled Tracker in any case, else the first worksheet. */
  main(): Sheet {
    const sheets = this.sheets();
    const found =
      sheets.find((s) => s.title.toLowerCase() === "tracker") ?? sheets[0];
    if (!found) throw fileError("FileUnreadable");
    return found;
  }

  /** The worksheet with this title in any case; never the main one. */
  tab(title: string): Sheet | undefined {
    const key = title.toLowerCase();
    const main = this.main();
    return this.sheets().find(
      (s) => s !== main && s.title.toLowerCase() === key,
    );
  }

  /** Adds an empty worksheet at the end of the tabs. */
  addSheet(title: string): Sheet {
    const main = this.main();
    const dir = dirOf(this.part);
    let n = 1;
    while (this.pkg.has(`${dir}worksheets/sheet${n}.xml`)) n++;
    const part = `${dir}worksheets/sheet${n}.xml`;

    // The new sheet uses the namespace (and prefix) of the main sheet.
    const prefix = prefixOf(main.root.name);
    const nsName = prefix ? `xmlns:${prefix.slice(0, -1)}` : "xmlns";
    const ns = attr(main.root, nsName);
    const empty = element(
      prefix + "worksheet",
      ns === undefined ? {} : { [nsName]: ns },
      [element(prefix + "sheetData")],
    );
    this.pkg.add(
      part,
      this.pkg.contentType(main.part) ?? WORKSHEET_CT,
      serializeXml({ before: DECLARATION, root: empty, after: "" }),
    );

    const relType =
      this.pkg.rels(this.part).find((r) => r.target === main.part)?.type ??
      WORKSHEET_REL;
    const rid = this.pkg.addRel(this.part, relType, part);

    const sheetsEl = ensureIn(this.root, WORKBOOK_ORDER, "sheets");
    const existing = childrenOf(sheetsEl, "sheet");
    const sheetId =
      Math.max(0, ...existing.map((e) => intAttr(e, "sheetId") ?? 0)) + 1;
    const idName =
      (existing.length > 0 &&
        relIdName(existing[existing.length - 1] as XmlElement)) ||
      "r:id";
    sheetsEl.children.push(
      element(prefixOf(sheetsEl.name) + "sheet", {
        name: title,
        sheetId: String(sheetId),
        [idName]: rid,
      }),
    );
    this.pkg.touch(this.part);

    const sheet = new Sheet(this.pkg, part, title, this.shared, () =>
      dropCalcChain(this.pkg, this.part),
    );
    this.tabs.push({ title, part, sheet });
    return sheet;
  }

  get changed(): boolean {
    return this.pkg.changed;
  }

  private get root(): XmlElement {
    return this.pkg.xml(this.part).root;
  }

  /** Saves the workbook. A workbook with formulas is marked to recalculate when opened. */
  async save(): Promise<Uint8Array> {
    if (this.sheets().some((s) => s.formulas().size > 0)) {
      const calc = ensureIn(this.root, WORKBOOK_ORDER, "calcPr");
      if (attr(calc, "fullCalcOnLoad") !== "1") {
        setAttr(calc, "fullCalcOnLoad", "1");
        this.pkg.touch(this.part);
      }
    }
    return this.pkg.save();
  }
}
