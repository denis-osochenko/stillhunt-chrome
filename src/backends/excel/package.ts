/** The Open Packaging container: parts, their relationships and content types. */
import { FileError } from "./file";
import {
  deflateEntry,
  inflate,
  readZip,
  writeZip,
  ZipEncryptedError,
  ZipError,
  type ZipEntry,
} from "./zip";
import {
  children,
  element,
  getAttr,
  parseXml,
  removeChild,
  serializeXml,
  XmlError,
  type XDocument,
} from "./xml";

export interface Rel {
  id: string;
  /** The last segment of the relationship type URI ("worksheet", "comments"…). */
  type: string;
  /** Part name for internal targets, the raw target otherwise. */
  target: string;
  external: boolean;
}

const REL_BASE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const CONTENT_TYPES = "[Content_Types].xml";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export const relsPathOf = (part: string): string => {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
};

function resolve(from: string, target: string): string {
  const segments = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const s of target.split("/")) {
    if (s === "..") segments.pop();
    else if (s !== "" && s !== ".") segments.push(s);
  }
  return segments.join("/");
}

/** A compound file (OLE2): an encrypted workbook or an old .xls. */
function compoundProblem(bytes: Uint8Array): FileError {
  const text = new TextDecoder("utf-16le").decode(
    bytes.subarray(0, bytes.length - (bytes.length % 2)),
  );
  return new FileError(
    text.includes("EncryptedPackage") ? "password" : "unreadable",
  );
}

const asFileError = (e: unknown): unknown => {
  if (e instanceof ZipEncryptedError) return new FileError("password");
  if (e instanceof ZipError || e instanceof XmlError)
    return new FileError("unreadable");
  return e;
};

export class Package {
  private readonly parsed = new Map<string, XDocument>();
  private readonly dirty = new Set<string>();

  private constructor(private entries: ZipEntry[]) {}

  static open(bytes: Uint8Array): Package {
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11)
      throw compoundProblem(bytes);
    try {
      return new Package(readZip(bytes));
    } catch (e) {
      throw asFileError(e);
    }
  }

  /** An empty package, to build a new file in. */
  static empty(): Package {
    const pkg = new Package([]);
    pkg.add(CONTENT_TYPES, {
      prolog: XML_HEAD,
      root: element(
        "Types",
        {
          xmlns: "http://schemas.openxmlformats.org/package/2006/content-types",
        },
        [
          element("Default", {
            Extension: "rels",
            ContentType:
              "application/vnd.openxmlformats-package.relationships+xml",
          }),
          element("Default", {
            Extension: "xml",
            ContentType: "application/xml",
          }),
        ],
      ),
    });
    return pkg;
  }

  names(): string[] {
    return this.entries.map((e) => e.name);
  }

  private entry(name: string): ZipEntry | undefined {
    const lower = name.toLowerCase();
    return this.entries.find((e) => e.name.toLowerCase() === lower);
  }

  /** Part names ignore case: the one spelling a part is kept under. */
  private canonical(name: string): string {
    return this.entry(name)?.name ?? name;
  }

  has(name: string): boolean {
    return this.parsed.has(name) || this.entry(name) !== undefined;
  }

  /** Parses a part (once). A missing or broken part makes the file unreadable. */
  async xml(name: string): Promise<XDocument> {
    const key = this.canonical(name);
    const cached = this.parsed.get(key);
    if (cached) return cached;
    const entry = this.entry(name);
    if (!entry) throw new FileError("unreadable");
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await inflate(entry),
      );
      const doc = parseXml(text);
      this.parsed.set(key, doc);
      return doc;
    } catch (e) {
      if (e instanceof TypeError) throw new FileError("unreadable");
      throw asFileError(e);
    }
  }

  /** The part's XML will be written again on save. */
  touch(name: string): void {
    this.dirty.add(this.canonical(name));
  }

  add(name: string, doc: XDocument, contentType?: string): void {
    const key = this.canonical(name);
    this.parsed.set(key, doc);
    this.dirty.add(key);
    if (contentType !== undefined) this.setContentType(name, contentType);
  }

  newPart(
    name: string,
    root: XDocument["root"],
    contentType?: string,
  ): XDocument {
    const doc = { prolog: XML_HEAD, root };
    this.add(name, doc, contentType);
    return doc;
  }

  private setContentType(name: string, contentType: string): void {
    const types = this.parsed.get(CONTENT_TYPES);
    if (!types) throw new FileError("unreadable");
    types.root.children.push(
      element("Override", {
        PartName: `/${name}`,
        ContentType: contentType,
      }),
    );
    this.touch(CONTENT_TYPES);
  }

  async contentType(name: string): Promise<string | undefined> {
    const { root } = await this.xml(CONTENT_TYPES);
    const override = children(root, "Override").find(
      (o) => getAttr(o, "PartName")?.toLowerCase() === `/${name}`.toLowerCase(),
    );
    if (override) return getAttr(override, "ContentType");
    const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    const fallback = children(root, "Default").find(
      (d) => getAttr(d, "Extension")?.toLowerCase() === extension,
    );
    return fallback && getAttr(fallback, "ContentType");
  }

  async remove(name: string): Promise<void> {
    const key = this.canonical(name);
    this.entries = this.entries.filter((e) => e.name !== key);
    this.parsed.delete(key);
    this.dirty.delete(key);
    const { root } = await this.xml(CONTENT_TYPES);
    for (const o of children(root, "Override"))
      if (getAttr(o, "PartName")?.toLowerCase() === `/${key}`.toLowerCase()) {
        removeChild(root, o);
        this.touch(CONTENT_TYPES);
      }
  }

  async rels(part: string): Promise<Rel[]> {
    const path = part === "" ? "_rels/.rels" : relsPathOf(part);
    if (!this.has(path)) return [];
    const { root } = await this.xml(path);
    return children(root, "Relationship").map((r) => {
      const external = getAttr(r, "TargetMode") === "External";
      const target = getAttr(r, "Target") ?? "";
      const type = getAttr(r, "Type") ?? "";
      return {
        id: getAttr(r, "Id") ?? "",
        type: type.slice(type.lastIndexOf("/") + 1),
        target: external ? target : resolve(part, target),
        external,
      };
    });
  }

  /**
   * Adds a relationship from `part` ("" for the package) to the part `target`,
   * or with `external` to an address outside the file; returns its id.
   */
  async addRel(
    part: string,
    type: string,
    target: string,
    external = false,
  ): Promise<string> {
    const path = part === "" ? "_rels/.rels" : relsPathOf(part);
    const doc = this.has(path)
      ? await this.xml(path)
      : this.newPart(
          path,
          element("Relationships", {
            xmlns:
              "http://schemas.openxmlformats.org/package/2006/relationships",
          }),
        );
    const used = new Set(
      children(doc.root, "Relationship").map((r) => getAttr(r, "Id")),
    );
    let n = 1;
    while (used.has(`rId${n}`)) n++;
    doc.root.children.push(
      element("Relationship", {
        Id: `rId${n}`,
        Type: REL_BASE + type,
        Target: external ? target : `/${target}`,
        ...(external && { TargetMode: "External" }),
      }),
    );
    this.touch(path);
    return `rId${n}`;
  }

  async removeRel(part: string, id: string): Promise<void> {
    const path = relsPathOf(part);
    const { root } = await this.xml(path);
    for (const r of children(root, "Relationship"))
      if (getAttr(r, "Id") === id) removeChild(root, r);
    this.touch(path);
  }

  async save(): Promise<Uint8Array> {
    const encoder = new TextEncoder();
    const out = [...this.entries];
    for (const name of this.dirty) {
      const doc = this.parsed.get(name) as XDocument;
      const i = out.findIndex((e) => e.name === name);
      const entry = await deflateEntry(
        name,
        encoder.encode(serializeXml(doc)),
        out[i],
      );
      if (i < 0) out.push(entry);
      else out[i] = entry;
    }
    return writeZip(out);
  }
}
