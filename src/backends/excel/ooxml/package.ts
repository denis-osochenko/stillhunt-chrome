/** An .xlsx file as its parts: XML trees read on demand, relationships and content types. */
import { cannotKeep, unreadable, WorkbookError } from "./errors";
import { parseXml, writeXml, type XmlDocument, type XmlElement } from "./xml";
import { ZipArchive } from "./zip";

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** The stream every password-protected Office file has, in the UTF-16 its container uses. */
const ENCRYPTED_STREAM = "EncryptedPackage";
const CONTENT_TYPES = "[Content_Types].xml";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
export const OFFICE_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Text parts a tracker never looks into; they are copied as they are. */
const IGNORED = /^(?:docprops|customxml)\/|pivotcacherecords|\/revisions\//;

export interface Relationship {
  id: string;
  /** The last segment of the type URI, for example `worksheet`. */
  kind: string;
  /** A part name for an internal target, the URL for an external one. */
  target: string;
  external: boolean;
}

function isEncrypted(bytes: Uint8Array): boolean {
  const mark = [...ENCRYPTED_STREAM].flatMap((c) => [c.charCodeAt(0), 0]);
  for (let i = 0; i + mark.length <= bytes.length; i += 2)
    if (bytes[i] === mark[0] && mark.every((b, k) => bytes[i + k] === b))
      return true;
  return false;
}

/** Text of a part: UTF-8 unless a byte order mark says UTF-16. */
function toText(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw unreadable("A part is not text.");
  }
}

/** `target` of a relationship of `part`, as a part name. */
export function resolveTarget(part: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const path = part.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") path.pop();
    else if (step !== "." && step !== "") path.push(step);
  }
  return path.join("/");
}

const relsPath = (part: string): string => {
  const cut = part.lastIndexOf("/") + 1;
  return `${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`;
};

const fold = (name: string): string => name.toLowerCase();

export class XlsxPackage {
  /** Unpacked text parts by case-folded name. */
  private readonly texts = new Map<string, string>();
  private readonly docs = new Map<string, XmlDocument>();
  private readonly changed = new Map<string, string>(); // folded name -> name to write

  private constructor(private readonly zip: ZipArchive) {}

  static empty(): XlsxPackage {
    return new XlsxPackage(new ZipArchive());
  }

  static async open(bytes: Uint8Array): Promise<XlsxPackage> {
    if (OLE_SIGNATURE.every((b, i) => bytes[i] === b))
      throw isEncrypted(bytes)
        ? new WorkbookError("password", "The file is encrypted.")
        : unreadable("An old Office file.");
    const pkg = new XlsxPackage(ZipArchive.read(bytes));
    await Promise.all(
      pkg.zip.names().map(async (name) => {
        if (!/\.(?:xml|rels|vml)$/.test(name) || IGNORED.test(name)) return;
        const data = await pkg.zip.get(name);
        if (data !== undefined) pkg.texts.set(name, toText(data));
      }),
    );
    return pkg;
  }

  names(): string[] {
    return [...new Set([...this.zip.names(), ...this.texts.keys()])];
  }

  has(part: string): boolean {
    return this.texts.has(fold(part)) || this.zip.has(part);
  }

  /** The raw text of a part that need not be well-formed XML (VML drawings). */
  text(part: string): string | undefined {
    return this.texts.get(fold(part));
  }

  setText(part: string, text: string): void {
    this.texts.set(fold(part), text);
    this.docs.delete(fold(part));
    this.changed.set(fold(part), part);
  }

  /** The root element of a part, or undefined when there is no such part. */
  find(part: string): XmlElement | undefined {
    const key = fold(part);
    let doc = this.docs.get(key);
    if (doc === undefined) {
      const text = this.texts.get(key);
      if (text === undefined) return undefined;
      doc = parseXml(text);
      this.docs.set(key, doc);
    }
    return doc.root;
  }

  xml(part: string): XmlElement {
    const root = this.find(part);
    if (root === undefined) throw unreadable(`${part} is missing.`);
    return root;
  }

  /** Marks a part whose tree was changed, so `save` writes it. */
  touch(part: string): void {
    if (!this.changed.has(fold(part))) this.changed.set(fold(part), part);
  }

  get dirty(): boolean {
    return this.changed.size > 0;
  }

  isChanged(part: string): boolean {
    return this.changed.has(fold(part));
  }

  rels(part: string): Relationship[] {
    const root = this.find(relsPath(part));
    if (root === undefined) return [];
    return root.all("Relationship").map((r) => {
      const target = r.get("Target") ?? "";
      const external = r.get("TargetMode") === "External";
      return {
        id: r.get("Id") ?? "",
        kind: (r.get("Type") ?? "").split("/").pop() ?? "",
        target: external ? target : resolveTarget(part, target),
        external,
      };
    });
  }

  /** Adds a relationship and returns its id. `target` is written as given. */
  addRel(part: string, type: string, target: string, external = false): string {
    const path = relsPath(part);
    if (!this.has(path))
      this.setText(path, `<Relationships xmlns="${REL_NS}"/>`);
    const root = this.xml(path);
    const used = new Set(root.elements().map((r) => r.get("Id")));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const rel = root.make("Relationship", {
      Id: `rId${n}`,
      Type: type,
      Target: target,
    });
    if (external) rel.set("TargetMode", "External");
    root.add(rel);
    this.touch(path);
    return `rId${n}`;
  }

  removeRel(part: string, id: string): void {
    const path = relsPath(part);
    const root = this.find(path);
    const rel = root?.all("Relationship").find((r) => r.get("Id") === id);
    if (root === undefined || rel === undefined) return;
    root.remove(rel);
    this.touch(path);
  }

  contentType(part: string): string | undefined {
    const root = this.xml(CONTENT_TYPES);
    const key = fold(`/${part}`);
    const own = root
      .all("Override")
      .find((o) => fold(o.get("PartName") ?? "") === key);
    if (own !== undefined) return own.get("ContentType");
    const ext = fold(part.slice(part.lastIndexOf(".") + 1));
    return root
      .all("Default")
      .find((d) => fold(d.get("Extension") ?? "") === ext)
      ?.get("ContentType");
  }

  /** Adds a part with its content type. */
  addPart(part: string, contentType: string, xml: string): void {
    const root = this.xml(CONTENT_TYPES);
    root.add(
      root.make("Override", { PartName: `/${part}`, ContentType: contentType }),
    );
    this.touch(CONTENT_TYPES);
    this.setText(part, xml);
  }

  removePart(part: string): void {
    const root = this.xml(CONTENT_TYPES);
    const key = fold(`/${part}`);
    const own = root
      .all("Override")
      .find((o) => fold(o.get("PartName") ?? "") === key);
    if (own !== undefined) {
      root.remove(own);
      this.touch(CONTENT_TYPES);
    }
    this.texts.delete(fold(part));
    this.docs.delete(fold(part));
    this.changed.delete(fold(part));
    this.zip.delete(part);
  }

  /** The bytes of the file with every changed part written; other parts keep the bytes they had. */
  async save(): Promise<Uint8Array<ArrayBuffer>> {
    for (const [key, name] of this.changed) {
      const doc = this.docs.get(key);
      const text = doc === undefined ? this.texts.get(key) : writeXml(doc);
      await this.zip.set(name, new TextEncoder().encode(text ?? ""));
    }
    this.changed.clear();
    return this.zip.toBytes();
  }

  /** The main workbook part; refuses files that are not plain workbooks. */
  workbookPart(): string {
    const rel = this.rels("").find((r) => r.kind === "officeDocument");
    if (rel === undefined || !this.has(rel.target))
      throw unreadable("There is no workbook.");
    const type = this.contentType(rel.target) ?? "";
    if (/macroEnabled/i.test(type)) throw cannotKeep("macros");
    if (!/spreadsheetml\.(?:sheet|template)\.main\+xml/i.test(type))
      throw unreadable("Not a workbook.");
    return rel.target;
  }
}
