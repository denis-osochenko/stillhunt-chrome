/** The parts of an .xlsx: which there are, how they relate, and which changed. */
import { fold } from "@/tracker/keys";
import { cannotKeep, passwordProtected, unreadable } from "./problems";
import { XmlElement, XmlError, decodeXml, parseXml, writeXml } from "./xml";
import { Zip, ZipError } from "./zip";

export const NS_MAIN =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const NS_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PACKAGE_REL =
  "http://schemas.openxmlformats.org/package/2006/relationships";
export const TYPE_SHEET =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
export const TYPE_STYLES =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";

/** One `Relationship`, its target resolved to a part name (or kept as is when external). */
export interface Relation {
  id: string;
  /** The last part of the type URI: `worksheet`, `styles`, `comments`, … */
  type: string;
  target: string;
  external: boolean;
}

export interface SheetInfo {
  name: string;
  part: string;
  /** Its place in the workbook; `localSheetId` counts from here. */
  index: number;
}

const folderOf = (part: string): string =>
  part.slice(0, part.lastIndexOf("/") + 1);

const relsPart = (part: string): string =>
  `${folderOf(part)}_rels/${part.slice(folderOf(part).length)}.rels`;

function resolve(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out = folderOf(base).split("/").slice(0, -1);
  for (const step of target.split("/"))
    if (step === "..") out.pop();
    else if (step !== ".") out.push(step);
  return out.join("/");
}

/** An OLE container: what Excel writes for a file with a password, and the old .xls format. */
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const isOle = (b: Uint8Array): boolean => OLE.every((x, i) => b[i] === x);

/** The streams Excel puts in the OLE file that holds an encrypted .xlsx. */
const ENCRYPTED_STREAMS = ["EncryptedPackage", "EncryptionInfo"];

/** Whether an OLE file names one of those streams (names are UTF-16). */
function isEncrypted(b: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(b);
  return ENCRYPTED_STREAMS.some((name) => text.includes([...name].join("\0")));
}

export class Workbook {
  private readonly trees = new Map<string, XmlElement>();
  private readonly changed = new Set<string>();
  private readonly relations = new Map<string, Relation[]>();
  private types = new XmlElement("Types");
  sheets: SheetInfo[] = [];
  /** The part named by the package as the workbook. */
  main = "";

  private constructor(readonly zip: Zip) {}

  /** Opens the bytes of a file; throws the reason when it is not a workbook we can read. */
  static async open(bytes: Uint8Array): Promise<Workbook> {
    if (isOle(bytes))
      throw isEncrypted(bytes) ? passwordProtected() : unreadable();
    return Workbook.readable(async () => {
      const book = new Workbook(Zip.read(bytes));
      await book.readStructure();
      return book;
    });
  }

  /** Runs a read; a broken part becomes "it isn't a readable Excel file". */
  static async readable<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (e) {
      if (e instanceof ZipError || e instanceof XmlError) throw unreadable();
      throw e;
    }
  }

  private async readStructure(): Promise<void> {
    this.types = await this.tree("[Content_Types].xml");
    const root = await this.rels("");
    const main = root.find((r) => r.type === "officeDocument");
    if (main === undefined) throw unreadable();
    this.main = main.target;
    if (
      root.some((r) => r.type === "origin") ||
      this.zip.names().some((n) => n.startsWith("_xmlsignatures/"))
    )
      throw cannotKeep("a digital signature");
    const rels = await this.rels(this.main);
    if (rels.some((r) => r.type === "revisionHeaders"))
      throw cannotKeep("tracked changes");
    const book = await this.tree(this.main);
    if (book.local !== "workbook") throw unreadable();
    const list = book.child("sheets")?.elements("sheet") ?? [];
    this.sheets = list.flatMap((s, index) => {
      const rel = rels.find((r) => r.id === s.getLocal("id"));
      // Chart sheets hold no cells; they keep their place in the count.
      return rel?.type === "worksheet"
        ? [{ name: s.get("name") ?? "", part: rel.target, index }]
        : [];
    });
    if (this.sheets.length === 0) throw unreadable();
  }

  has(part: string): boolean {
    return this.trees.has(part) || this.zip.has(part);
  }

  /** The part as text, without parsing it; for a quick look whether it matters. */
  async source(part: string): Promise<string> {
    if (this.changed.has(part)) return String(this.trees.get(part));
    return decodeXml(await this.zip.bytes(part));
  }

  /** The part's tree, shared by all readers; call `touch` after changing it. */
  async tree(part: string): Promise<XmlElement> {
    const known = this.trees.get(part);
    if (known !== undefined) return known;
    const root = parseXml(await this.source(part));
    this.trees.set(part, root);
    return root;
  }

  touch(part: string): void {
    this.changed.add(part);
  }

  /** Parts replaced as raw text (VML drawings are not always well-formed XML). */
  async replace(part: string, text: string): Promise<void> {
    await this.zip.set(part, new TextEncoder().encode(text));
  }

  get dirty(): boolean {
    return this.changed.size > 0;
  }

  /** The relationships of a part ("" is the package itself). */
  async rels(part: string): Promise<Relation[]> {
    const known = this.relations.get(part);
    if (known !== undefined) return known;
    const file = relsPart(part);
    const list = this.has(file)
      ? (await this.tree(file)).elements("Relationship").map((r) => {
          const external = r.get("TargetMode") === "External";
          const target = r.get("Target") ?? "";
          const type = r.get("Type") ?? "";
          return {
            id: r.get("Id") ?? "",
            type: type.slice(type.lastIndexOf("/") + 1),
            target: external ? target : resolve(part, target),
            external,
          };
        })
      : [];
    this.relations.set(part, list);
    return list;
  }

  /** Runs `fn` on each `Relationship` of a part; it returns whether it changed it. */
  async changeRels(
    part: string,
    fn: (rel: XmlElement) => boolean,
  ): Promise<void> {
    const file = relsPart(part);
    const changed = (await this.tree(file)).elements("Relationship").filter(fn);
    if (changed.length === 0) return;
    this.touch(file);
    this.relations.delete(part);
  }

  /** Parts whose content type ends in one of these. */
  async partsOfType(...endings: string[]): Promise<string[]> {
    const matches = (type: string | undefined): boolean =>
      endings.some((e) => type?.endsWith(e));
    const out = this.types
      .elements("Override")
      .filter((o) => matches(o.get("ContentType")))
      .map((o) => (o.get("PartName") ?? "").replace(/^\//, ""));
    return out.filter((p) => this.has(p));
  }

  /** The tab with this title, any case. */
  sheet(title: string): SheetInfo | undefined {
    return this.sheets.find((s) => fold(s.name) === fold(title));
  }

  /** The titles of all tabs in order, also of those without cells (chart sheets). */
  async titles(): Promise<string[]> {
    const list = (await this.tree(this.main)).child("sheets");
    return (list?.elements("sheet") ?? []).map((s) => s.get("name") ?? "");
  }

  async hasTitle(title: string): Promise<boolean> {
    return (await this.titles()).some((t) => fold(t) === fold(title));
  }

  /** The tab titled "Tracker", else the first one. */
  mainSheet(): SheetInfo {
    return this.sheet("Tracker") ?? (this.sheets[0] as SheetInfo);
  }

  private async addRelation(
    from: string,
    type: string,
    target: string,
  ): Promise<string> {
    const file = relsPart(from);
    let tree: XmlElement;
    if (this.has(file)) tree = await this.tree(file);
    else {
      tree = new XmlElement("Relationships", { xmlns: NS_PACKAGE_REL });
      this.trees.set(file, tree);
    }
    const used = new Set(tree.elements().map((r) => r.get("Id")));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const base = folderOf(from);
    tree.children.push(
      tree.make("Relationship", {
        Id: `rId${n}`,
        Type: `${NS_REL}/${type}`,
        Target: target.startsWith(base)
          ? target.slice(base.length)
          : "/" + target,
      }),
    );
    this.touch(file);
    this.relations.delete(from);
    return `rId${n}`;
  }

  private addType(part: string, type: string): void {
    this.types.children.push(
      this.types.make("Override", { PartName: "/" + part, ContentType: type }),
    );
    this.touch("[Content_Types].xml");
  }

  /** Adds a part the workbook points at (its styles, when it had none). */
  async addPart(
    part: string,
    type: string,
    relation: string,
    root: XmlElement,
  ): Promise<string> {
    this.trees.set(part, root);
    this.touch(part);
    this.addType(part, type);
    return this.addRelation(this.main, relation, part);
  }

  /** Adds a tab at the end. */
  async addSheet(name: string, root: XmlElement): Promise<SheetInfo> {
    const base = folderOf(this.main);
    let n = 1;
    while (this.has(`${base}worksheets/sheet${n}.xml`)) n++;
    const part = `${base}worksheets/sheet${n}.xml`;
    const id = await this.addPart(part, TYPE_SHEET, "worksheet", root);
    const book = await this.tree(this.main);
    const sheets = book.child("sheets") as XmlElement;
    const ids = sheets.elements("sheet").map((s) => Number(s.get("sheetId")));
    const el = sheets.make("sheet", { name, sheetId: Math.max(0, ...ids) + 1 });
    // The workbook's own prefix for relationships; declared here when it has none.
    const prefix = [...book.attrs].find(
      ([k, v]) => k.startsWith("xmlns:") && v.endsWith("/relationships"),
    )?.[0];
    if (prefix === undefined) el.set("xmlns:r", NS_REL);
    el.set(`${prefix?.slice(6) ?? "r"}:id`, id);
    sheets.children.push(el);
    this.touch(this.main);
    const info = { name, part, index: sheets.elements("sheet").length - 1 };
    this.sheets.push(info);
    return info;
  }

  /** Forgets the calculation order: Excel rebuilds it, and a stale one is an error. */
  private async dropCalcChain(): Promise<void> {
    const file = relsPart(this.main);
    const chain = (await this.rels(this.main)).find(
      (r) => r.type === "calcChain",
    );
    if (chain === undefined) return;
    const rels = await this.tree(file);
    const rel = rels.elements().find((r) => r.get("Id") === chain.id);
    if (rel) rels.remove(rel);
    this.touch(file);
    for (const o of this.types.elements("Override"))
      if (o.get("PartName") === "/" + chain.target) this.types.remove(o);
    this.touch("[Content_Types].xml");
    this.relations.delete(this.main);
    this.zip.delete(chain.target);
  }

  /** Asks Excel and Google Sheets to calculate every formula on opening (Excel PRD §5). */
  private async recalculateOnOpen(): Promise<void> {
    const book = await this.tree(this.main);
    let calc = book.child("calcPr");
    if (calc === undefined) {
      calc = book.make("calcPr");
      insertInOrder(book, calc, WORKBOOK_ORDER);
    }
    if (calc.get("fullCalcOnLoad") === "1") return;
    calc.set("fullCalcOnLoad", 1);
    this.touch(this.main);
  }

  /** The whole file with the changes in it. */
  async save(): Promise<Uint8Array> {
    await this.dropCalcChain();
    await this.recalculateOnOpen();
    for (const part of this.changed)
      await this.zip.set(part, writeXml(this.trees.get(part) as XmlElement));
    this.changed.clear();
    return this.zip.toBytes();
  }
}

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
];

/** The schema fixes the order of a worksheet's parts; Excel calls a file with another order damaged. */
export const SHEET_ORDER = [
  "sheetPr",
  "dimension",
  "sheetViews",
  "sheetFormatPr",
  "cols",
  "sheetData",
  "sheetCalcPr",
  "sheetProtection",
  "protectedRanges",
  "scenarios",
  "autoFilter",
  "sortState",
  "dataConsolidate",
  "customSheetViews",
  "mergeCells",
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
];

/** Puts `el` after the last child that belongs before it (or beside its own kind). */
export function insertInOrder(
  parent: XmlElement,
  el: XmlElement,
  order: readonly string[],
): void {
  const before = new Set(order.slice(0, order.indexOf(el.local) + 1));
  let at = 0;
  parent.children.forEach((c, i) => {
    if (typeof c !== "string" && before.has(c.local)) at = i + 1;
  });
  parent.children.splice(at, 0, el);
}
