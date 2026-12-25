/**
 * An OPC package (the parts of an .xlsx file) over the zip container. Parts we
 * do not change are written back as they were stored (excel HLD §4); only parts
 * that were touched, added or removed are compressed again.
 */
import {
  ZipError,
  deflateEntry,
  inflateEntry,
  readZip,
  writeZip,
  type ZipEntry,
} from "./zip";
import {
  attr,
  childrenOf,
  element,
  isElement,
  localName,
  parseXml,
  prefixOf,
  serializeXml,
  setAttr,
  type XmlDocument,
} from "./xml";

const CONTENT_TYPES = "[Content_Types].xml";
const TEXT_PART = /\.(xml|rels|vml)$/i;
const RELS_TYPE = "application/vnd.openxmlformats-package.relationships+xml";
const RELS_TEMPLATE =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
const DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

export interface Relationship {
  id: string;
  type: string;
  /** The part name the target resolves to, or the raw URL when external. */
  target: string;
  external: boolean;
}

interface Part {
  /** No leading slash. */
  name: string;
  /** The archive entry, while the part is unchanged. */
  entry?: ZipEntry;
  /** Decoded text of an XML-like part, or the text of an added part. */
  text?: string;
  /** The parsed tree, once xml() has been called. */
  doc?: XmlDocument;
  /** Must be written again on save. */
  dirty: boolean;
}

function normalise(name: string): string {
  return name.replace(/^\/+/, "");
}

function keyOf(name: string): string {
  return normalise(name).toLowerCase();
}

function dirOf(name: string): string {
  const slash = name.lastIndexOf("/");
  return slash < 0 ? "" : name.slice(0, slash + 1);
}

/** The rels part of a source: `xl/a.xml` has `xl/_rels/a.xml.rels`; the package root has `_rels/.rels`. */
function relsOf(source: string): string {
  const name = normalise(source);
  if (name === "") return "_rels/.rels";
  const slash = name.lastIndexOf("/");
  return `${name.slice(0, slash + 1)}_rels/${name.slice(slash + 1)}.rels`;
}

/** Joins and normalises path segments, resolving "." and "..". */
function normalisePath(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

function resolveTarget(source: string, target: string): string {
  return target.startsWith("/")
    ? normalisePath(target)
    : normalisePath(dirOf(source) + target);
}

/** The target as a path from the source's folder. */
function relativeTarget(source: string, target: string): string {
  const from = dirOf(source).split("/").filter(Boolean);
  const to = target.split("/");
  let common = 0;
  while (
    common < from.length &&
    common < to.length - 1 &&
    from[common]?.toLowerCase() === to[common]?.toLowerCase()
  ) {
    common++;
  }
  const ups = Array<string>(from.length - common).fill("..");
  return [...ups, ...to.slice(common)].join("/");
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= name.lastIndexOf("/") ? "" : name.slice(dot + 1);
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  return new TextDecoder("utf-8").decode(bytes);
}

/** Sets the declared encoding of a text to UTF-8, adding a declaration when there is none. */
function withUtf8Declaration(text: string): string {
  if (!text.startsWith("<?xml")) return DECLARATION + text;
  const end = text.indexOf("?>");
  if (end < 0) return text;
  const decl = text.slice(0, end);
  const rest = text.slice(end);
  const at = decl.indexOf("encoding");
  if (at < 0) return `${decl} encoding="UTF-8"${rest}`;
  let j = at + "encoding".length;
  while (decl.charCodeAt(j) === 32) j++;
  if (decl[j] !== "=") return text;
  j++;
  while (decl.charCodeAt(j) === 32) j++;
  const quote = decl[j];
  if (quote !== '"' && quote !== "'") return text;
  const close = decl.indexOf(quote, j + 1);
  if (close < 0) return text;
  return decl.slice(0, j) + quote + "UTF-8" + decl.slice(close) + rest;
}

function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(withUtf8Declaration(text));
}

export class Package {
  private readonly parts: Part[];
  private modified = false;

  private constructor(parts: Part[]) {
    this.parts = parts;
  }

  static async open(bytes: Uint8Array): Promise<Package> {
    const entries = readZip(bytes);
    const parts = await Promise.all(
      entries.map(async (entry): Promise<Part> => {
        const name = normalise(entry.name);
        const part: Part = { name, entry, dirty: false };
        if (TEXT_PART.test(name))
          part.text = decodeText(await inflateEntry(entry));
        return part;
      }),
    );
    const pkg = new Package(parts);
    if (!pkg.has(CONTENT_TYPES))
      throw new ZipError("the file has no [Content_Types].xml");
    pkg.xml(CONTENT_TYPES);
    return pkg;
  }

  private find(name: string): Part | undefined {
    const key = keyOf(name);
    return this.parts.find((p) => keyOf(p.name) === key);
  }

  private part(name: string): Part {
    const part = this.find(name);
    if (!part) throw new Error(`the package has no part ${normalise(name)}`);
    return part;
  }

  private drop(part: Part): void {
    this.parts.splice(this.parts.indexOf(part), 1);
  }

  names(): string[] {
    return this.parts.map((p) => p.name);
  }

  has(name: string): boolean {
    return this.find(name) !== undefined;
  }

  text(name: string): string {
    const part = this.part(name);
    if (part.doc) return serializeXml(part.doc);
    if (part.text === undefined)
      throw new Error(`${normalise(name)} is not an XML part`);
    return part.text;
  }

  xml(name: string): XmlDocument {
    const part = this.part(name);
    if (!part.doc) part.doc = parseXml(this.text(name));
    return part.doc;
  }

  touch(name: string): void {
    const part = this.part(name);
    if (part.text === undefined && !part.doc)
      throw new Error(`${normalise(name)} is not an XML part`);
    part.dirty = true;
    this.modified = true;
  }

  add(name: string, contentType: string, xml: string): void {
    const n = normalise(name);
    if (this.find(n)) throw new Error(`the package already has ${n}`);
    this.parts.push({ name: n, text: xml, dirty: true });
    this.modified = true;
    if (this.contentType(n) !== contentType) this.setOverride(n, contentType);
  }

  remove(name: string): void {
    const part = this.find(name);
    if (!part) return;
    this.drop(part);
    const rels = this.find(relsOf(part.name));
    if (rels) this.drop(rels);
    const root = this.xml(CONTENT_TYPES).root;
    const gone = new Set([keyOf(part.name), keyOf(relsOf(part.name))]);
    root.children = root.children.filter(
      (n) =>
        !(
          isElement(n) &&
          localName(n.name) === "Override" &&
          gone.has(keyOf(attr(n, "PartName") ?? ""))
        ),
    );
    this.touch(CONTENT_TYPES);
  }

  contentType(name: string): string | undefined {
    const root = this.xml(CONTENT_TYPES).root;
    const n = keyOf(name);
    const override = childrenOf(root, "Override").find(
      (e) => keyOf(attr(e, "PartName") ?? "") === n,
    );
    if (override) return attr(override, "ContentType");
    const ext = extensionOf(n);
    const dflt = childrenOf(root, "Default").find(
      (e) => (attr(e, "Extension") ?? "").toLowerCase() === ext,
    );
    return dflt ? attr(dflt, "ContentType") : undefined;
  }

  private setOverride(name: string, contentType: string): void {
    const root = this.xml(CONTENT_TYPES).root;
    const partName = `/${normalise(name)}`;
    const existing = childrenOf(root, "Override").find(
      (e) => keyOf(attr(e, "PartName") ?? "") === keyOf(partName),
    );
    if (existing) setAttr(existing, "ContentType", contentType);
    else {
      root.children.push(
        element(prefixOf(root.name) + "Override", {
          PartName: partName,
          ContentType: contentType,
        }),
      );
    }
    this.touch(CONTENT_TYPES);
  }

  rels(name: string): Relationship[] {
    const relsName = relsOf(name);
    if (!this.has(relsName)) return [];
    const source = normalise(name);
    return childrenOf(this.xml(relsName).root, "Relationship").map((el) => {
      const external = attr(el, "TargetMode") === "External";
      const target = attr(el, "Target") ?? "";
      return {
        id: attr(el, "Id") ?? "",
        type: attr(el, "Type") ?? "",
        target: external ? target : resolveTarget(source, target),
        external,
      };
    });
  }

  addRel(source: string, type: string, target: string): string {
    const src = normalise(source);
    const tgt = normalise(target);
    const relsName = relsOf(src);
    if (!this.has(relsName)) {
      this.parts.push({ name: relsName, text: RELS_TEMPLATE, dirty: true });
      this.modified = true;
    }
    if (this.contentType(relsName) !== RELS_TYPE)
      this.setOverride(relsName, RELS_TYPE);
    const root = this.xml(relsName).root;
    let max = 0;
    for (const el of childrenOf(root, "Relationship")) {
      const match = /^rId(\d+)$/.exec(attr(el, "Id") ?? "");
      if (match) max = Math.max(max, Number(match[1]));
    }
    const id = `rId${max + 1}`;
    root.children.push(
      element(prefixOf(root.name) + "Relationship", {
        Id: id,
        Type: type,
        Target: relativeTarget(src, tgt),
      }),
    );
    this.touch(relsName);
    return id;
  }

  removeRel(source: string, id: string): void {
    const relsName = relsOf(source);
    if (!this.has(relsName)) return;
    const root = this.xml(relsName).root;
    const before = root.children.length;
    root.children = root.children.filter(
      (n) =>
        !(
          isElement(n) &&
          localName(n.name) === "Relationship" &&
          attr(n, "Id") === id
        ),
    );
    if (root.children.length !== before) this.touch(relsName);
  }

  get changed(): boolean {
    return this.modified;
  }

  async save(): Promise<Uint8Array> {
    const entries: ZipEntry[] = [];
    for (const part of this.parts) {
      if (part.entry && !part.dirty) {
        entries.push(part.entry);
        continue;
      }
      const text = part.doc ? serializeXml(part.doc) : (part.text ?? "");
      // A touched part gets a UTF-8 declaration; an added one is written as its text was given.
      const bytes = part.entry
        ? encodeText(text)
        : new TextEncoder().encode(text);
      entries.push(await deflateEntry(part.name, bytes));
    }
    return writeZip(entries);
  }
}
