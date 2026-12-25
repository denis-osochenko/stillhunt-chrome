// The Open Packaging layer of an .xlsx file (Excel HLD §7): parts, content
// types and relationships, edited in place.
import {
  attr,
  childrenOf,
  isElement,
  localName,
  make,
  parseXml,
  serializeXml,
  setAttr,
  XmlError,
  type XmlDocument,
  type XmlElement,
} from "./xml";
import { readZip, writeZip, type ZipArchive } from "./zip";

/** Not an Open Packaging file: bad zip, no [Content_Types].xml or no root relationship to a workbook. */
export class PackageError extends Error {}

export interface Relationship {
  id: string;
  type: string; // the last path segment ("worksheet")
  target: string; // absolute part path, or the raw URL when external
  external: boolean;
}

const TYPES = "/[Content_Types].xml";
const TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const RELS_TYPE = "application/vnd.openxmlformats-package.relationships+xml";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

interface Part {
  name: string; // as in the zip, with a leading "/"
  data?: string; // replaces what the zip holds
  doc?: XmlDocument;
  touched?: boolean;
}

/** OPC compares part names without case. */
const key = (part: string): string => part.toLowerCase();

const folder = (part: string): string =>
  part.slice(0, part.lastIndexOf("/") + 1);

/** The override of a part; its PartName may be percent-encoded where the zip name is not. */
function overrideOf(types: XmlElement, part: string): XmlElement | undefined {
  return childrenOf(types, "Override").find((el) => {
    const name = key(attr(el, "PartName") ?? "");
    return name === key(part) || name === key(encodeURI(part));
  });
}

function relsPart(source: string): string {
  return `${folder(source)}_rels/${source.slice(folder(source).length)}.rels`;
}

/** The part a .rels part belongs to; "/" for the package's. */
function sourceOf(rels: string): string | null {
  const m = /^(.*\/)_rels\/([^/]*)\.rels$/i.exec(rels);
  return m ? `${m[1]}${m[2]}` : null;
}

function resolve(source: string, target: string): string {
  const path = target.startsWith("/") ? target : folder(source) + target;
  const out: string[] = [];
  for (const step of path.split("/")) {
    if (step === "..") out.pop();
    else if (step !== "." && step !== "") out.push(step);
  }
  return `/${out.join("/")}`;
}

function relative(source: string, part: string): string {
  const from = folder(source).split("/").slice(1, -1);
  const to = part.slice(1).split("/");
  let same = 0;
  while (
    same < from.length &&
    same < to.length - 1 &&
    key(from.slice(same, same + 1).join()) ===
      key(to.slice(same, same + 1).join())
  )
    same++;
  const path = [...from.slice(same).map(() => ".."), ...to.slice(same)];
  return encodeURI(path.join("/")).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

/** Bytes are never guessed at: a wrong guess would be written back. */
function decode(bytes: Uint8Array): string {
  const [a, b] = bytes;
  const encoding =
    (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0)
      ? "utf-16le"
      : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c)
        ? "utf-16be"
        : "utf-8";
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch (error) {
    throw new XmlError("A part is not readable text", { cause: error });
  }
  const declared = /^<\?xml[^>]*?\sencoding\s*=\s*["']([^"']*)["']/.exec(text);
  if (declared && !/^(utf-?(8|16)(le|be)?|us-ascii)$/i.test(declared[1] ?? ""))
    throw new XmlError(`Unsupported encoding ${declared[1]}`);
  return text;
}

/** Written parts are UTF-8, so the declaration must not say otherwise. */
function encode(text: string): Uint8Array {
  return new TextEncoder().encode(
    text.replace(
      /^(\uFEFF?<\?xml[^>]*?\sencoding\s*=\s*["'])(?:utf-?16(?:le|be)?|us-ascii)/i,
      "$1UTF-8",
    ),
  );
}

export class XlsxPackage {
  private readonly items = new Map<string, Part>();
  /** Zip names of the parts to leave out of the next save. */
  private readonly removed = new Set<string>();
  private changed = false;

  private constructor(private readonly archive: ZipArchive | null) {}

  static async open(bytes: Uint8Array): Promise<XlsxPackage> {
    try {
      const archive = await readZip(bytes);
      const pkg = new XlsxPackage(archive);
      for (const entry of archive.names()) {
        if (entry.endsWith("/")) continue; // a folder, not a part
        const name = `/${entry}`;
        if (pkg.items.has(key(name)))
          throw new PackageError(`Two parts are named ${name}`);
        pkg.items.set(key(name), { name });
      }
      if (!pkg.has(TYPES)) throw new PackageError("No [Content_Types].xml");
      pkg.xml(TYPES);
      const main = pkg
        .rels("/")
        .find((r) => r.type === "officeDocument" && !r.external);
      const root = main && pkg.xml(main.target)?.root;
      if (!root || localName(root.name) !== "workbook")
        throw new PackageError("The package holds no workbook");
      return pkg;
    } catch (error) {
      if (error instanceof PackageError) throw error;
      throw new PackageError("Not a readable package", { cause: error });
    }
  }

  /** An empty package with content types and no parts. */
  static empty(): XlsxPackage {
    const pkg = new XlsxPackage(null);
    pkg.items.set(key(TYPES), {
      name: TYPES,
      data:
        `${DECL}<Types xmlns="${TYPES_NS}">` +
        `<Default Extension="rels" ContentType="${RELS_TYPE}"/>` +
        `<Default Extension="xml" ContentType="application/xml"/></Types>`,
    });
    return pkg;
  }

  parts(): string[] {
    return [...this.items.values()]
      .map((p) => p.name)
      .filter((name) => name !== TYPES);
  }

  has(part: string): boolean {
    return this.items.has(key(part));
  }

  text(part: string): string | undefined {
    const item = this.items.get(key(part));
    return item && this.textOfPart(item);
  }

  private textOfPart(item: Part): string {
    if (item.touched && item.doc) return serializeXml(item.doc);
    if (item.data !== undefined) return item.data;
    const stored = this.archive?.read(item.name.slice(1));
    if (!stored) throw new Error(`No content for ${item.name}`);
    return decode(stored);
  }

  /** The parsed part, always the same object; call `touch` after changing it. */
  xml(part: string): XmlDocument | undefined {
    const item = this.items.get(key(part));
    if (!item) return undefined;
    item.doc ??= parseXml(this.textOfPart(item));
    return item.doc;
  }

  touch(part: string): void {
    const item = this.items.get(key(part));
    if (!item) throw new Error(`No part ${part}`);
    this.xml(part);
    item.touched = true;
    this.changed = true;
  }

  /** The root of a part that has to be there. */
  private rootOf(part: string): XmlElement {
    const doc = this.xml(part);
    if (!doc) throw new Error(`No part ${part}`);
    return doc.root;
  }

  /** Adds or replaces a part. */
  put(part: string, content: string | XmlDocument, contentType: string): void {
    const known = this.items.get(key(part));
    const name = known?.name ?? part;
    this.items.set(
      key(part),
      typeof content === "string"
        ? { name, data: content }
        : { name, doc: content, touched: true },
    );
    this.changed = true;
    if (key(part) !== key(TYPES)) this.setContentType(name, contentType);
  }

  /** Removes the part, its content type override, its .rels part and every relationship that targets it. */
  remove(part: string): void {
    if (key(part) === key(TYPES)) throw new Error("The content types stay");
    const gone = new Set([key(part), key(relsPart(part))]);
    // Find everything first: a part that cannot be parsed leaves all as it was.
    const links: { rels: string; root: XmlElement; dead: Set<XmlElement> }[] =
      [];
    for (const rels of this.parts()) {
      const source = sourceOf(rels);
      if (source === null || gone.has(key(rels))) continue;
      const root = this.rootOf(rels);
      const dead = new Set(
        childrenOf(root, "Relationship").filter((el) => {
          const r = this.relationship(source, el);
          return !r.external && key(r.target) === key(part);
        }),
      );
      if (dead.size > 0) links.push({ rels, root, dead });
    }
    const types = this.rootOf(TYPES);
    const overrides = new Set(
      [part, relsPart(part)].map((p) => overrideOf(types, p)).filter(Boolean),
    );

    for (const { rels, root, dead } of links) {
      root.children = root.children.filter(
        (c) => !isElement(c) || !dead.has(c),
      );
      this.touch(rels);
    }
    if (overrides.size > 0) {
      types.children = types.children.filter(
        (c) => !isElement(c) || !overrides.has(c),
      );
      this.touch(TYPES);
    }
    for (const k of gone) {
      const item = this.items.get(k);
      if (!item) continue;
      if (this.archive?.read(item.name.slice(1)))
        this.removed.add(item.name.slice(1));
      this.items.delete(k);
    }
    this.changed = true;
  }

  /** The override, else the default by extension. */
  contentType(part: string): string | undefined {
    const override = overrideOf(this.rootOf(TYPES), part);
    if (override) return attr(override, "ContentType");
    return this.defaultType(part);
  }

  private defaultType(part: string): string | undefined {
    const extension = key(part.slice(part.lastIndexOf(".") + 1));
    const found = childrenOf(this.rootOf(TYPES), "Default").find(
      (el) => key(attr(el, "Extension") ?? "") === extension,
    );
    return found && attr(found, "ContentType");
  }

  private setContentType(part: string, type: string): void {
    if (this.contentType(part) === type) return;
    const types = this.rootOf(TYPES);
    const override = overrideOf(types, part);
    if (override) setAttr(override, "ContentType", type);
    else
      types.children.push(
        make(types, "Override", { PartName: part, ContentType: type }),
      );
    this.touch(TYPES);
  }

  /** Of a part; "/" for the package. */
  rels(part: string): Relationship[] {
    const root = this.xml(relsPart(part))?.root;
    if (!root) return [];
    return childrenOf(root, "Relationship").map((el) =>
      this.relationship(part, el),
    );
  }

  private relationship(source: string, el: XmlElement): Relationship {
    const raw = attr(el, "Target") ?? "";
    const external = attr(el, "TargetMode") === "External";
    let target = raw;
    // "#Sheet1!A1" points inside the source, not at a part.
    if (!external && !raw.startsWith("#")) {
      target = resolve(source, raw);
      let item = this.items.get(key(target));
      if (!item && target.includes("%")) {
        try {
          target = decodeURIComponent(target);
          item = this.items.get(key(target));
        } catch {
          // A lone "%" is part of the name.
        }
      }
      target = item?.name ?? target;
    }
    const type = attr(el, "Type") ?? "";
    return {
      id: attr(el, "Id") ?? "",
      type: type.slice(type.lastIndexOf("/") + 1),
      target,
      external,
    };
  }

  /** Gives relationships of a part another target, written as is; `next` returns undefined to keep one. */
  retarget(
    part: string,
    next: (id: string, target: string) => string | undefined,
  ): void {
    const root = this.xml(relsPart(part))?.root;
    for (const el of root ? childrenOf(root, "Relationship") : []) {
      const to = next(attr(el, "Id") ?? "", attr(el, "Target") ?? "");
      if (to === undefined) continue;
      setAttr(el, "Target", to);
      this.touch(relsPart(part));
    }
  }

  /** Returns the new id. `target` is a part path, written relative to `part`, or a URL. */
  addRel(part: string, typeUri: string, target: string): string {
    const external = /^[a-z][a-z0-9+.-]*:/i.test(target);
    const rels = relsPart(part);
    if (!this.has(rels))
      this.put(rels, `${DECL}<Relationships xmlns="${RELS_NS}"/>`, RELS_TYPE);
    const root = this.rootOf(rels);
    const used = childrenOf(root, "Relationship").map((el) =>
      Number(/^rId(\d+)$/.exec(attr(el, "Id") ?? "")?.[1] ?? 0),
    );
    const id = `rId${used.reduce((a, b) => Math.max(a, b), 0) + 1}`;
    const attrs: Record<string, string> = {
      Id: id,
      Type: typeUri,
      Target:
        external || !target.startsWith("/") ? target : relative(part, target),
    };
    if (external) attrs.TargetMode = "External";
    root.children.push(make(root, "Relationship", attrs));
    this.touch(rels);
    return id;
  }

  private changes(): Map<string, Uint8Array | null> {
    const changes = new Map<string, Uint8Array | null>();
    for (const name of this.removed) changes.set(name, null);
    for (const item of this.items.values()) {
      if (item.touched || item.data !== undefined)
        changes.set(item.name.slice(1), encode(this.textOfPart(item)));
    }
    return changes;
  }

  /** Whether anything changed since the package was opened or last saved. */
  dirty(): boolean {
    return this.changed;
  }

  /** The package stays usable: later saves contain the changes of earlier ones. */
  async save(): Promise<Uint8Array> {
    this.changed = false;
    return writeZip(this.archive, this.changes());
  }
}
