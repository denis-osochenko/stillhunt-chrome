/** Parts, relationships and content types of an OOXML package (excel LLD §4.2). */
import { XlsxError } from "./errors";
import {
  budget,
  packEntry,
  readEntry,
  readZip,
  writeZip,
  type ZipEntry,
} from "./zip";
import {
  attr,
  createElement,
  elements,
  parseXml,
  removeChild,
  serializeXml,
  type XmlDocument,
} from "./xml";

export const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
export const CONTENT_TYPES = "[Content_Types].xml";
const DECL =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' as const;

export interface Rel {
  id: string;
  type: string;
  /** Part name for an internal target; the address as written for an external one. */
  target: string;
  external: boolean;
}

/** The last segment of a relationship type: "worksheet", "comments", … */
export const relKind = (type: string): string =>
  type.slice(type.lastIndexOf("/") + 1);

interface Part {
  /** The archive entry; absent for a part added here. */
  entry?: ZipEntry;
  /** Source of a text part. */
  text?: string;
  doc?: XmlDocument;
  /** New source set by `setText`. */
  pending?: string;
}

const isText = (name: string): boolean => /\.(xml|rels|vml)$/i.test(name);

/** `target` as written in the relationships of `source`, resolved to a part name. */
export function resolveTarget(source: string, target: string): string {
  const base = target.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") base.pop();
    else if (step !== "" && step !== ".") base.push(step);
  }
  return base.join("/");
}

export function relsPath(source: string): string {
  const at = source.lastIndexOf("/") + 1;
  return `${source.slice(0, at)}_rels/${source.slice(at)}.rels`;
}

export class XlsxPackage {
  private readonly parts = new Map<string, Part>();
  private removed = false;

  static async open(bytes: Uint8Array): Promise<XlsxPackage> {
    const pkg = new XlsxPackage();
    const spent = budget();
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    for (const entry of readZip(bytes)) {
      if (entry.encrypted) throw new XlsxError("encrypted");
      const part: Part = { entry };
      if (isText(entry.name)) {
        const data = await readEntry(entry, spent);
        try {
          part.text = utf8.decode(data);
        } catch {
          throw new XlsxError("corrupt", "not UTF-8");
        }
      }
      pkg.parts.set(entry.name, part);
    }
    if (!pkg.parts.has(CONTENT_TYPES)) throw new XlsxError("corrupt");
    return pkg;
  }

  names(): string[] {
    return [...this.parts.keys()];
  }

  has(name: string): boolean {
    return this.parts.has(name);
  }

  /** The part as it was read or added. */
  text(name: string): string {
    const part = this.parts.get(name);
    const text = part?.pending ?? part?.text;
    if (text === undefined) throw new XlsxError("corrupt", `missing ${name}`);
    return text;
  }

  /** Replaces the source of a part that is edited as text. */
  setText(name: string, text: string): void {
    const part = this.parts.get(name);
    if (part) part.doc = undefined;
    this.parts.set(name, { ...part, pending: text });
  }

  /** The parsed part; changes to it are written by `save`. */
  xml(name: string): XmlDocument {
    const part = this.parts.get(name);
    const text = part?.pending ?? part?.text;
    if (part === undefined || text === undefined)
      throw new XlsxError("corrupt", `missing ${name}`);
    part.doc ??= parseXml(text);
    return part.doc;
  }

  add(name: string, text: string, contentType?: string): void {
    this.parts.set(name, { text });
    if (contentType === undefined) return;
    const root = this.xml(CONTENT_TYPES).root;
    root.children.push(
      createElement(root, "Override", {
        PartName: `/${name}`,
        ContentType: contentType,
      }),
    );
  }

  remove(name: string): void {
    if (!this.parts.delete(name)) return;
    this.removed = true;
    const root = this.xml(CONTENT_TYPES).root;
    for (const el of elements(root, "Override"))
      if (attr(el, "PartName") === `/${name}`) removeChild(root, el);
  }

  contentType(name: string): string | undefined {
    const root = this.xml(CONTENT_TYPES).root;
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    let byDefault: string | undefined;
    for (const el of elements(root)) {
      if (el.local === "Override" && attr(el, "PartName") === `/${name}`)
        return attr(el, "ContentType");
      if (
        el.local === "Default" &&
        attr(el, "Extension")?.toLowerCase() === ext
      )
        byDefault = attr(el, "ContentType");
    }
    return byDefault;
  }

  /** The relationships of a part; "" is the package itself. */
  rels(source: string): Rel[] {
    const path = relsPath(source);
    if (!this.parts.has(path)) return [];
    return elements(this.xml(path).root, "Relationship").map((el) => {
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

  /**
   * Adds a relationship to an internal part, or to an outside address, and
   * returns its id.
   */
  addRel(
    source: string,
    type: string,
    target: string,
    external = false,
  ): string {
    const path = relsPath(source);
    if (!this.parts.has(path))
      this.parts.set(path, {
        text: `${DECL}<Relationships xmlns="${PKG_REL}"></Relationships>`,
      });
    const root = this.xml(path).root;
    const used = new Set(elements(root).map((el) => attr(el, "Id")));
    let n = 1;
    while (used.has(`rId${n}`)) n++;
    root.children.push(
      createElement(root, "Relationship", {
        Id: `rId${n}`,
        Type: type.includes("/") ? type : `${REL_NS}/${type}`,
        Target: external ? target : `/${target}`,
        ...(external ? { TargetMode: "External" } : {}),
      }),
    );
    return `rId${n}`;
  }

  removeRel(source: string, id: string): void {
    const root = this.xml(relsPath(source)).root;
    for (const el of elements(root))
      if (attr(el, "Id") === id) removeChild(root, el);
  }

  private changedText(part: Part): string | undefined {
    const now = part.doc ? serializeXml(part.doc) : part.pending;
    if (part.entry === undefined) return now ?? part.text;
    return now === part.text ? undefined : now;
  }

  changed(): boolean {
    return (
      this.removed ||
      [...this.parts.values()].some((p) => this.changedText(p) !== undefined)
    );
  }

  /** Untouched entries keep their compressed bytes; new ones go last. */
  async save(): Promise<Uint8Array> {
    const utf8 = new TextEncoder();
    const entries: ZipEntry[] = [];
    for (const [name, part] of this.parts) {
      const text = this.changedText(part);
      entries.push(
        text === undefined
          ? (part.entry as ZipEntry)
          : await packEntry(name, utf8.encode(text), part.entry),
      );
    }
    return writeZip(entries);
  }
}
