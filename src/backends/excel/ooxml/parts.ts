/** The parts of the package, their content types and relationships (excel LLD §2). */
import { fileProblem } from "@/errors";
import {
  attr,
  childrenOf,
  localName,
  make,
  parseXml,
  serializeXml,
  setAttr,
  type XmlDocument,
  type XmlElement,
} from "./xml";
import { ZipError, type ZipEntry } from "./zip";

const CONTENT_TYPES = "[Content_Types].xml";
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PACKAGE_NS = "http://schemas.openxmlformats.org/package/2006";
const OFFICE_RELATIONSHIPS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

interface Part {
  /** Set while the part is as it was read. */
  entry?: ZipEntry;
  bytes?: Uint8Array;
  text?: string;
  doc?: XmlDocument;
}

/**
 * The child of `parent` named `name`; a missing one is created at its place in
 * `order`, the schema's sequence of the parent's children.
 */
export function ensureChild(
  parent: XmlElement,
  name: string,
  order: readonly string[],
): XmlElement {
  const found = childrenOf(parent, name)[0];
  if (found) return found;
  const rank = order.indexOf(name);
  let at = 0;
  parent.children.forEach((node, i) => {
    if (node.kind !== "element") return;
    const other = order.indexOf(localName(node));
    if (other >= 0 && other < rank) at = i + 1;
  });
  const created = make(parent, name);
  parent.children.splice(at, 0, created);
  return created;
}

function decodePart(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

function relsPath(source: string): string {
  const folder = folderOf(source);
  return `${folder}_rels/${source.slice(folder.length)}.rels`;
}

/** The part a relationships part belongs to; null when `path` is not one. */
function sourceOf(path: string): string | null {
  const m = /^(.*?)_rels\/([^/]*)\.rels$/.exec(path);
  return m ? `${m[1]}${m[2]}` : null;
}

function resolve(source: string, target: string): string {
  const out: string[] = [];
  const full = target.startsWith("/") ? target : folderOf(source) + target;
  for (const step of full.split("/")) {
    if (step === "..") out.pop();
    else if (step !== "" && step !== ".") out.push(step);
  }
  return out.join("/");
}

function relative(source: string, target: string): string {
  const from = folderOf(source).split("/").slice(0, -1);
  const to = target.split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same])
    same++;
  return "../".repeat(from.length - same) + to.slice(same).join("/");
}

export class Parts {
  private readonly parts = new Map<string, Part>();
  private dirty = false;

  /** Unpacks every XML part; the others are only ever copied. */
  static async load(entries: readonly ZipEntry[]): Promise<Parts> {
    const out = new Parts();
    for (const entry of entries) {
      if (out.parts.has(entry.name)) throw new ZipError("A part twice.");
      out.parts.set(entry.name, { entry });
    }
    const unpack = async (name: string) => {
      const part = out.parts.get(name);
      if (part?.entry) part.bytes = await part.entry.read();
    };
    await unpack(CONTENT_TYPES);
    const typed = new Set<string>();
    for (const el of childrenOf(out.xml(CONTENT_TYPES).root, "Override")) {
      if (attr(el, "ContentType")?.endsWith("xml"))
        typed.add((attr(el, "PartName") ?? "").slice(1));
    }
    for (const name of out.parts.keys())
      if (name !== CONTENT_TYPES)
        if (typed.has(name) || /\.(xml|rels|vml)$/i.test(name))
          await unpack(name);
    return out;
  }

  /** A package with nothing but its content types. */
  static empty(): Parts {
    const out = new Parts();
    out.parts.set(CONTENT_TYPES, {
      text:
        `${DECLARATION}<Types xmlns="${PACKAGE_NS}/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/></Types>',
    });
    out.dirty = true;
    return out;
  }

  names(): string[] {
    return [...this.parts.keys()];
  }

  has(path: string): boolean {
    return this.parts.has(path);
  }

  get changed(): boolean {
    return this.dirty;
  }

  /** Every XML part is parsed at most once. Read only by convention. */
  xml(path: string): XmlDocument {
    const part = this.parts.get(path);
    if (part?.doc) return part.doc;
    try {
      const text = part?.text ?? (part?.bytes && decodePart(part.bytes));
      if (!part || text === undefined) throw new Error(`No part ${path}.`);
      part.doc = parseXml(text);
      return part.doc;
    } catch {
      throw fileProblem("unreadable");
    }
  }

  /** The same tree as `xml`, marking the part changed. */
  change(path: string): XmlDocument {
    const doc = this.xml(path);
    const part = this.parts.get(path) as Part;
    delete part.entry;
    this.dirty = true;
    return doc;
  }

  add(path: string, contentType: string, xml: string): void {
    if (this.parts.has(path)) throw new Error(`${path} exists already.`);
    this.parts.set(path, { text: xml });
    const { root } = this.change(CONTENT_TYPES);
    root.children.push(
      make(root, "Override", {
        PartName: `/${path}`,
        ContentType: contentType,
      }),
    );
  }

  /** Removes a part, its content type, its own relationships and those to it. */
  remove(path: string): void {
    if (!this.parts.delete(path)) return;
    this.parts.delete(relsPath(path));
    this.dirty = true;
    this.drop(CONTENT_TYPES, (el) => attr(el, "PartName") === `/${path}`);
    for (const name of this.names()) {
      const source = sourceOf(name);
      if (source === null) continue;
      this.drop(name, (el) => this.targetOf(source, el) === path);
    }
  }

  private drop(path: string, gone: (el: XmlElement) => boolean): void {
    const { root } = this.xml(path);
    const kept = root.children.filter((n) => n.kind !== "element" || !gone(n));
    if (kept.length === root.children.length) return;
    this.change(path).root.children = kept;
  }

  /** The full path a relationship points at; null for one outside the package. */
  private targetOf(source: string, el: XmlElement): string | null {
    const target = attr(el, "Target");
    if (target === undefined || attr(el, "TargetMode") === "External")
      return null;
    const path = resolve(source, target);
    if (this.parts.has(path)) return path;
    // Part names compare without case, and a target may be percent-encoded.
    let plain = path;
    try {
      plain = decodeURIComponent(path);
    } catch {
      // Not an escape after all.
    }
    const wanted = plain.toLowerCase();
    return this.names().find((n) => n.toLowerCase() === wanted) ?? path;
  }

  private relationships(source: string): XmlElement[] {
    const path = relsPath(source);
    return this.has(path)
      ? childrenOf(this.xml(path).root, "Relationship")
      : [];
  }

  /** Targets (full paths) of a part's relationships whose type ends in `/<kind>`; "" is the package. */
  related(path: string, kind: string): { id: string; path: string }[] {
    return this.relationships(path).flatMap((el) => {
      if (!attr(el, "Type")?.endsWith(`/${kind}`)) return [];
      const target = this.targetOf(path, el);
      return target === null
        ? []
        : [{ id: attr(el, "Id") ?? "", path: target }];
    });
  }

  /** The namespace of relationship types, which differs in a "strict" file. */
  private relationshipBase(): string {
    const main = this.relationships("")
      .map((el) => attr(el, "Type") ?? "")
      .find((type) => type.endsWith("/officeDocument"));
    return main?.slice(0, main.lastIndexOf("/")) ?? OFFICE_RELATIONSHIPS;
  }

  /** Adds a relationship from `path` to the part `target`, or to an `external` address; returns its id. */
  relate(path: string, kind: string, target: string, external = false): string {
    const rels = relsPath(path);
    if (!this.has(rels))
      this.parts.set(rels, {
        text: `${DECLARATION}<Relationships xmlns="${PACKAGE_NS}/relationships"/>`,
      });
    const used = new Set(this.relationships(path).map((el) => attr(el, "Id")));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const base = this.relationshipBase();
    const { root } = this.change(rels);
    const el = make(root, "Relationship");
    setAttr(el, "Id", `rId${n}`);
    setAttr(el, "Type", `${base}/${kind}`);
    setAttr(el, "Target", external ? target : relative(path, target));
    if (external) setAttr(el, "TargetMode", "External");
    root.children.push(el);
    return `rId${n}`;
  }

  /** The package as `writeZip` takes it: unchanged parts as they were read. */
  zipEntries(): (ZipEntry | { name: string; data: Uint8Array })[] {
    const encoder = new TextEncoder();
    return [...this.parts].map(([name, part]) => {
      if (part.entry) return part.entry;
      let text = part.text ?? "";
      if (part.doc) {
        const before = part.doc.before.replace(
          /(encoding=["'])UTF-16(?:[LB]E)?/i,
          "$1UTF-8",
        );
        text = serializeXml({ ...part.doc, before });
      }
      return { name, data: encoder.encode(text) };
    });
  }
}
