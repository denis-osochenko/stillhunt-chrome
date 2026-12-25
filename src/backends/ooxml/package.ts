// The parts of an .xlsx, their relationships and content types (excel LLD §2.1).
import { posix } from "./path";
import {
  attr,
  element,
  elements,
  parseXml,
  prefixOf,
  serializeDocument,
  type XmlDocument,
} from "./xml";
import { readEntry, readZip, writeZip, type ZipEntry } from "./zip";
import { fileProblem } from "@/errors";

const CONTENT_TYPES = "[Content_Types].xml";
const PKG_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_BASE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface Relationship {
  id: string;
  /** The last path segment of the type, so Strict workbooks read the same. */
  type: string;
  /** The part's name, or the address of an external target. */
  target: string;
  external: boolean;
}

const notReadable = () => fileProblem({ reason: "not-readable" });

const relsName = (part: string): string =>
  part === ""
    ? "_rels/.rels"
    : posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`);

function decode(bytes: Uint8Array): string {
  const [a, b] = [bytes[0], bytes[1]];
  const encoding =
    (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0)
      ? "utf-16le"
      : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c)
        ? "utf-16be"
        : "utf-8";
  const text = new TextDecoder(encoding).decode(bytes);
  // Written back as UTF-8, so the declaration must say so.
  return text.replace(
    /^(<\?xml[^>]*encoding=["'])UTF-16(?:LE|BE)?/i,
    "$1UTF-8",
  );
}

const isXml = (name: string): boolean => /\.(xml|rels|vml)$/i.test(name);

export class OoxmlPackage {
  private constructor(
    private readonly entries: ReadonlyMap<string, ZipEntry>,
    private readonly raw: ReadonlyMap<string, Uint8Array>,
    private readonly decoded: Map<string, string>,
    /** Changed and added parts; null is a removed one. */
    private readonly changes: Map<string, string | null>,
  ) {}

  /** Unpacks the XML parts; pictures and other binary parts are only copied. */
  static async open(bytes: Uint8Array): Promise<OoxmlPackage> {
    const entries = new Map(readZip(bytes).map((e) => [e.name, e]));
    const raw = new Map(
      await Promise.all(
        [...entries.values()]
          .filter((e) => isXml(e.name))
          .map(async (e) => [e.name, await readEntry(e)] as const),
      ),
    );
    if (!entries.has(CONTENT_TYPES)) throw notReadable();
    return new OoxmlPackage(entries, raw, new Map(), new Map());
  }

  /** A copy that shares everything until it changes. */
  copy(): OoxmlPackage {
    return new OoxmlPackage(
      this.entries,
      this.raw,
      this.decoded,
      new Map(this.changes),
    );
  }

  get changed(): boolean {
    return this.changes.size > 0;
  }

  names(): string[] {
    const all = new Set([...this.entries.keys(), ...this.changes.keys()]);
    return [...all].filter((n) => this.has(n));
  }

  has(name: string): boolean {
    const change = this.changes.get(name);
    return change === undefined ? this.entries.has(name) : change !== null;
  }

  text(name: string): string {
    const change = this.changes.get(name);
    if (typeof change === "string") return change;
    let text = this.decoded.get(name);
    if (text === undefined) {
      const bytes = this.raw.get(name);
      if (!bytes || change === null) throw notReadable();
      text = decode(bytes);
      if (text.includes("<!DOCTYPE")) throw notReadable();
      this.decoded.set(name, text);
    }
    return text;
  }

  xml(name: string): XmlDocument {
    return parseXml(this.text(name));
  }

  set(name: string, text: string): void {
    this.changes.set(name, text);
  }

  private edit(name: string, change: (doc: XmlDocument) => void): void {
    const doc = this.xml(name);
    change(doc);
    this.set(name, serializeDocument(doc));
  }

  contentType(name: string): string | undefined {
    const types = this.xml(CONTENT_TYPES).root;
    const override = elements(types, "Override").find(
      (o) => attr(o, "PartName") === `/${name}`,
    );
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    const found =
      override ??
      elements(types, "Default").find(
        (d) => attr(d, "Extension")?.toLowerCase() === ext,
      );
    return found && attr(found, "ContentType");
  }

  add(name: string, text: string, contentType: string): void {
    this.set(name, text);
    if (this.contentType(name) === contentType) return;
    this.edit(CONTENT_TYPES, ({ root }) => {
      root.children.push(
        element(`${prefixOf(root.name)}Override`, {
          PartName: `/${name}`,
          ContentType: contentType,
        }),
      );
    });
  }

  /** Removes the part, its content type and the relationships that point to it. */
  remove(name: string): void {
    for (const rels of this.names().filter((n) => n.endsWith(".rels"))) {
      const source = posix.join(
        posix.dirname(posix.dirname(rels)),
        posix.basename(rels).slice(0, -".rels".length),
      );
      for (const r of this.relationships(source === "." ? "" : source))
        if (!r.external && r.target === name)
          this.removeRelationship(source === "." ? "" : source, r.id);
    }
    this.edit(CONTENT_TYPES, ({ root }) => {
      root.children = root.children.filter(
        (c) => typeof c === "string" || attr(c, "PartName") !== `/${name}`,
      );
    });
    this.changes.set(name, null);
  }

  /** The relationships of a part; "" is the package itself. */
  relationships(part: string): Relationship[] {
    const rels = relsName(part);
    if (!this.has(rels)) return [];
    return elements(this.xml(rels).root, "Relationship").map((r) => {
      const external = attr(r, "TargetMode") === "External";
      const target = attr(r, "Target") ?? "";
      const type = attr(r, "Type") ?? "";
      return {
        id: attr(r, "Id") ?? "",
        type: type.slice(type.lastIndexOf("/") + 1),
        external,
        target: external
          ? target
          : target.startsWith("/")
            ? target.slice(1)
            : posix.join(posix.dirname(part), target),
      };
    });
  }

  /** `type` is the last segment of an office document type, or a whole URI. */
  addRelationship(
    part: string,
    type: string,
    target: string,
    external = false,
  ): string {
    const rels = relsName(part);
    if (!this.has(rels))
      this.set(rels, `<Relationships xmlns="${PKG_RELS}"></Relationships>`);
    const used = new Set(this.relationships(part).map((r) => r.id));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    this.edit(rels, ({ root }) => {
      root.children.push(
        element(`${prefixOf(root.name)}Relationship`, {
          Id: `rId${n}`,
          Type: type.includes("://") ? type : `${REL_BASE}/${type}`,
          Target: external
            ? target
            : posix.relative(posix.dirname(part), target),
          TargetMode: external ? "External" : undefined,
        }),
      );
      if (root.close === "") root.close = `</${root.name}>`;
    });
    return `rId${n}`;
  }

  removeRelationship(part: string, id: string): void {
    this.edit(relsName(part), ({ root }) => {
      root.children = root.children.filter(
        (c) => typeof c === "string" || attr(c, "Id") !== id,
      );
    });
  }

  /** The main part, found through the package relationships. */
  officeDocument(): string {
    const main = this.relationships("").find(
      (r) => r.type === "officeDocument",
    );
    if (!main || !this.has(main.target)) throw notReadable();
    return main.target;
  }

  async toBytes(): Promise<Uint8Array> {
    const encoder = new TextEncoder();
    const out = [];
    for (const name of this.names()) {
      const change = this.changes.get(name);
      out.push(
        typeof change === "string"
          ? { name, content: encoder.encode(change) }
          : (this.entries.get(name) as ZipEntry),
      );
    }
    return writeZip(out);
  }
}
