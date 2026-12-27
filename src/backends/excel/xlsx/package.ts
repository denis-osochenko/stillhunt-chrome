/** The parts of an Office file and the relationships between them. Parts are parsed when asked for and written only when edited. */
import { unreadable } from "./problem";
import {
  decodeBytes,
  parseXml,
  writeXml,
  type XmlDocument,
  type XmlElement,
} from "./xml";
import { pack, readZip, unpack, writeZip, type ZipEntry } from "./zip";

export const CONTENT_TYPES = "[Content_Types].xml";
/** The names of the two variants of the format, which no file may mix. Excel saves the second as "Strict Open XML". */
export const TRANSITIONAL = {
  relationships:
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  spreadsheet: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
};
const STRICT: typeof TRANSITIONAL = {
  relationships: "http://purl.oclc.org/ooxml/officeDocument/relationships",
  spreadsheet: "http://purl.oclc.org/ooxml/spreadsheetml/main",
};
export const XML_HEAD =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** 1 January 1980, the first date a zip file can hold. */
const NO_TIME = 0x00210000;

export interface Relationship {
  id: string;
  /** The last word of the type, the same in both variants of the format: `worksheet`, `comments`. */
  type: string;
  /** The part it points to, or the address when `external`. */
  target: string;
  external: boolean;
  element: XmlElement;
}

interface Part {
  name: string;
  entry?: ZipEntry;
  /** Absent for a part that is not XML: a picture, a font. */
  text?: string;
  doc?: XmlDocument;
  edited: boolean;
}

const keyOf = (name: string): string =>
  name.replace(/\\/g, "/").replace(/^\//, "").toLowerCase();
const folderOf = (name: string): string =>
  name.slice(0, name.lastIndexOf("/") + 1);
const relsOf = (name: string): string =>
  `${folderOf(name)}_rels/${name.slice(folderOf(name).length)}.rels`;

/** A target as a part name: absolute, or relative to the folder of the part that names it. */
function resolve(from: string, target: string): string {
  const path = decodeURI(target.split("#")[0] ?? "").replace(/\\/g, "/");
  if (path.startsWith("/")) return path.slice(1);
  const out: string[] = [];
  for (const step of (folderOf(from) + path).split("/")) {
    if (step === "..") out.pop();
    else if (step !== "." && step !== "") out.push(step);
  }
  return out.join("/");
}

export class Package {
  private readonly parts = new Map<string, Part>();

  private constructor(parts: Part[]) {
    for (const p of parts) this.parts.set(keyOf(p.name), p);
  }

  static async open(bytes: Uint8Array): Promise<Package> {
    const parts = readZip(bytes).map(async (entry): Promise<Part> => {
      const part: Part = { name: entry.name, entry, edited: false };
      if (/\.(xml|rels|vml)$/i.test(entry.name))
        part.text = decodeBytes(await unpack(entry));
      return part;
    });
    return new Package(await Promise.all(parts));
  }

  /** A package made here, from part names and their XML. */
  static create(parts: Record<string, string>): Package {
    return new Package(
      Object.entries(parts).map(([name, text]) => ({
        name,
        text: XML_HEAD + text,
        edited: true,
      })),
    );
  }

  get edited(): boolean {
    return [...this.parts.values()].some((p) => p.edited);
  }

  /** The names new parts have to use. */
  get variant(): typeof TRANSITIONAL {
    const strict = this.relationships("").some((r) =>
      r.element.attr("Type")?.startsWith(STRICT.relationships),
    );
    return strict ? STRICT : TRANSITIONAL;
  }

  has(name: string): boolean {
    return this.parts.has(keyOf(name));
  }

  names(): string[] {
    return [...this.parts.values()].map((p) => p.name);
  }

  /** The source text of a part, for a quick look before parsing it. */
  text(name: string): string | undefined {
    const p = this.parts.get(keyOf(name));
    return p?.doc && p.edited ? writeXml(p.doc) : p?.text;
  }

  setText(name: string, text: string): void {
    const p = this.parts.get(keyOf(name));
    if (p === undefined || p.text === text) return;
    p.text = text;
    delete p.doc;
    p.edited = true;
  }

  /** The root element, to read. */
  root(name: string): XmlElement {
    const p = this.parts.get(keyOf(name));
    if (p?.text === undefined) throw unreadable();
    p.doc ??= parseXml(p.text);
    return p.doc.root;
  }

  /** The root element, to change: the part is written again. */
  edit(name: string): XmlElement {
    const root = this.root(name);
    (this.parts.get(keyOf(name)) as Part).edited = true;
    return root;
  }

  relationships(of: string): Relationship[] {
    const name = relsOf(of);
    if (!this.has(name)) return [];
    return this.root(name)
      .all("Relationship")
      .map((element) => {
        const external = element.attr("TargetMode") === "External";
        const target = element.attr("Target") ?? "";
        return {
          id: element.attr("Id") ?? "",
          type: (element.attr("Type") ?? "").replace(/^.*\//, ""),
          target: external ? target : resolve(of, target),
          external,
          element,
        };
      });
  }

  /** Marks the relationships of `of` as changed after an edit of a `Relationship.element`. */
  editRelationships(of: string): XmlElement {
    return this.edit(relsOf(of));
  }

  /** Adds a relationship and returns its ID. */
  relate(of: string, type: string, target: string, external = false): string {
    const name = relsOf(of);
    if (!this.has(name))
      this.put(
        name,
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>',
      );
    const taken = new Set(this.relationships(of).map((r) => r.id));
    let n = taken.size + 1;
    while (taken.has(`rId${n}`)) n++;
    const root = this.edit(name);
    const el = root.make("Relationship", {
      Id: `rId${n}`,
      Type: `${this.variant.relationships}/${type}`,
      Target: external ? target : `/${target}`,
    });
    if (external) el.set("TargetMode", "External");
    root.children.push(el);
    return `rId${n}`;
  }

  private put(name: string, xml: string): void {
    this.parts.set(keyOf(name), { name, text: XML_HEAD + xml, edited: true });
  }

  contentTypes(): string[] {
    return this.root(CONTENT_TYPES)
      .elements()
      .map((e) => e.attr("ContentType") ?? "");
  }

  add(name: string, contentType: string, xml: string): void {
    this.put(name, xml);
    const types = this.edit(CONTENT_TYPES);
    types.children.push(
      types.make("Override", {
        PartName: `/${name}`,
        ContentType: contentType,
      }),
    );
  }

  /** Removes a part together with the relationship `from` has to it. */
  remove(name: string, from: string): void {
    if (!this.parts.delete(keyOf(name))) return;
    const types = this.edit(CONTENT_TYPES);
    for (const o of types.all("Override"))
      if (keyOf(o.attr("PartName") ?? "") === keyOf(name)) types.remove(o);
    const rels = this.editRelationships(from);
    for (const r of this.relationships(from))
      if (keyOf(r.target) === keyOf(name)) rels.remove(r.element);
  }

  async bytes(): Promise<Uint8Array> {
    const entries = [...this.parts.values()].map((p): Promise<ZipEntry> => {
      if (!p.edited && p.entry) return Promise.resolve(p.entry);
      const text = p.doc ? writeXml(p.doc) : (p.text ?? "");
      const time = p.entry?.time ?? NO_TIME;
      return pack(p.name, new TextEncoder().encode(text), time);
    });
    return writeZip(await Promise.all(entries));
  }
}
