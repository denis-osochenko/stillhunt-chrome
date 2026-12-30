/**
 * The parts of an `.xlsx` package, their relationships and content types (excel LLD §4.2).
 * A part that is not changed keeps its packed bytes.
 */
import { unreadable } from "./error";
import { appendTo, type El, escape, parseXml, setAttr, splice } from "./xml";
import {
  MAX_UNPACKED,
  packEntry,
  readZip,
  unpack,
  writeZip,
  type ZipEntry,
} from "./zip";

const TYPES = "[Content_Types].xml";
const REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORKBOOK_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const RELS_CONTENT_TYPE =
  "application/vnd.openxmlformats-package.relationships+xml";

export interface Relationship {
  id: string;
  /** The last part of the type's address, such as `worksheet`. */
  kind: string;
  /** The part's path, or the address as written when `external`. */
  target: string;
  external: boolean;
  /** A place in this file, `Tab!A1` of a target written as `#Tab!A1`. */
  place?: string;
}

interface Part {
  name: string;
  /** Absent for a part added or changed here. */
  entry?: ZipEntry;
  bytes: Uint8Array;
  text?: string;
  root?: El;
  changed: boolean;
}

/** `../charts/a.xml` or `/xl/a.xml` as a path of the package. */
export function resolveTarget(from: string, target: string): string {
  const path = target.split("#")[0] as string;
  const base = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const step of path.split("/")) {
    if (step === "..") base.pop();
    else if (step !== "" && step !== ".") base.push(step);
  }
  return base.join("/");
}

/** The place behind `#` of a target inside the file. */
function placeOf(target: string): string | undefined {
  if (!target.startsWith("#")) return undefined;
  try {
    return decodeURIComponent(target.slice(1));
  } catch {
    return target.slice(1);
  }
}

const relsPath = (part: string): string => {
  const cut = part.lastIndexOf("/") + 1;
  return `${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`;
};

function decode(bytes: Uint8Array): string {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : null;
  try {
    return new TextDecoder(utf16 ?? "utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw unreadable("text that is not UTF-8 or UTF-16");
  }
}

/** The declaration names UTF-8, which is what a changed part is written as. */
const asUtf8 = (text: string): string =>
  text.replace(
    /^(<\?xml[^>]*?encoding\s*=\s*)(?:"[^"]*"|'[^']*')/,
    '$1"UTF-8"',
  );

export class Package {
  private readonly parts = new Map<string, Part>();

  private constructor() {}

  static async open(bytes: Uint8Array): Promise<Package> {
    const pkg = new Package();
    const budget = { left: MAX_UNPACKED };
    for (const entry of readZip(bytes))
      pkg.parts.set(entry.name.toLowerCase(), {
        name: entry.name,
        entry,
        bytes: await unpack(entry, budget),
        changed: false,
      });
    if (!pkg.has(TYPES)) throw unreadable("no content types");
    return pkg;
  }

  /** A package made here, from its parts in order. */
  static create(parts: readonly { name: string; text: string }[]): Package {
    const pkg = new Package();
    for (const p of parts) pkg.put(p.name, p.text);
    return pkg;
  }

  get changed(): boolean {
    return [...this.parts.values()].some((p) => p.changed);
  }

  names(): string[] {
    return [...this.parts.values()].map((p) => p.name);
  }

  has(path: string): boolean {
    return this.parts.has(path.toLowerCase());
  }

  private part(path: string): Part {
    const p = this.parts.get(path.toLowerCase());
    if (p === undefined) throw unreadable(`no part ${path}`);
    return p;
  }

  text(path: string): string {
    const p = this.part(path);
    return (p.text ??= decode(p.bytes));
  }

  /** The part's root element; parsed once per content. */
  xml(path: string): El {
    const p = this.part(path);
    return (p.root ??= parseXml(this.text(path)));
  }

  /** Replaces a part's text; the same text is no change. */
  setText(path: string, text: string): void {
    const p = this.part(path);
    if (this.text(path) === text) return;
    this.put(p.name, text);
  }

  private put(name: string, text: string): void {
    const written = asUtf8(text);
    this.parts.set(name.toLowerCase(), {
      name,
      bytes: new TextEncoder().encode(written),
      text: written,
      changed: true,
    });
  }

  contentType(path: string): string | undefined {
    const lower = path.toLowerCase();
    const root = this.xml(TYPES);
    const own = root
      .all("Override")
      .find((o) => o.attr("PartName")?.toLowerCase() === `/${lower}`);
    if (own !== undefined) return own.attr("ContentType");
    const ext = lower.slice(lower.lastIndexOf(".") + 1);
    return root
      .all("Default")
      .find((d) => d.attr("Extension")?.toLowerCase() === ext)
      ?.attr("ContentType");
  }

  /** Relationships of a part; `""` is the package itself. */
  rels(part: string): Relationship[] {
    const path = relsPath(part);
    if (!this.has(path)) return [];
    return this.xml(path)
      .all("Relationship")
      .map((r) => {
        const target = r.attr("Target") ?? "";
        const external = r.attr("TargetMode") === "External";
        const place = placeOf(target);
        return {
          id: r.attr("Id") ?? "",
          kind: (r.attr("Type") ?? "").split("/").pop() ?? "",
          target: external ? target : this.known(resolveTarget(part, target)),
          external,
          ...(place === undefined ? {} : { place }),
        };
      });
  }

  /** The name a target has in the package, also when it is written in another case or percent-encoded. */
  private known(target: string): string {
    const found = this.parts.get(target.toLowerCase());
    if (found !== undefined) return found.name;
    try {
      return (
        this.parts.get(decodeURIComponent(target).toLowerCase())?.name ?? target
      );
    } catch {
      return target;
    }
  }

  /** The workbook part: found through the package's relationships, never by its usual name. */
  workbookPath(): string {
    const rel = this.rels("").find((r) => r.kind === "officeDocument");
    if (rel === undefined || !this.has(rel.target))
      throw unreadable("no workbook");
    if (this.contentType(rel.target) !== WORKBOOK_TYPE)
      throw unreadable("not the content type of .xlsx");
    const root = this.xml(rel.target);
    const xmlns = root.prefix ? `xmlns:${root.prefix.slice(0, -1)}` : "xmlns";
    if (root.attrs().get(xmlns) !== MAIN_NS)
      throw unreadable("not the transitional format");
    return rel.target;
  }

  /** Adds a part that `from` points at; its path gets a free number. Returns the path and the relationship's id. */
  addPart(
    from: string,
    path: (n: number) => string,
    kind: string,
    contentType: string,
    text: string,
  ): { path: string; id: string } {
    let n = 1;
    while (this.has(path(n))) n++;
    const name = path(n);
    this.put(name, text);
    const types = this.xml(TYPES);
    this.setText(
      TYPES,
      splice(types.src, [
        appendTo(
          types,
          `<${types.prefix}Override PartName="/${escape(name)}" ContentType="${contentType}"/>`,
        ),
      ]),
    );
    const id = this.addRelationship(from, kind, `/${name}`);
    return { path: name, id };
  }

  private addRelationship(from: string, kind: string, target: string): string {
    const path = relsPath(from);
    if (!this.has(path))
      this.put(
        path,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
      );
    const used = new Set(this.rels(from).map((r) => r.id));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const root = this.xml(path);
    this.setText(
      path,
      splice(root.src, [
        appendTo(
          root,
          `<${root.prefix}Relationship Id="rId${n}" Type="${REL_TYPE}/${kind}" Target="${escape(target)}"/>`,
        ),
      ]),
    );
    return `rId${n}`;
  }

  /** Gives a relationship a type that is not one of the office document's. */
  setRelationshipType(from: string, id: string, type: string): void {
    this.setRelationship(from, id, "Type", type);
  }

  /** A relationship of `from` to an address outside the file; its id. */
  addExternal(from: string, kind: string, address: string): string {
    const id = this.addRelationship(from, kind, address);
    this.setRelationship(from, id, "TargetMode", "External");
    return id;
  }

  private setRelationship(
    from: string,
    id: string,
    name: string,
    value: string,
  ): void {
    const path = relsPath(from);
    const rel = this.xml(path)
      .all("Relationship")
      .find((r) => r.attr("Id") === id);
    if (rel === undefined) throw unreadable(`no relationship ${id}`);
    this.setText(path, splice(this.text(path), [setAttr(rel, name, value)]));
  }

  /** Removes a part with `from`'s relationship to it and its content type. */
  dropPart(from: string, path: string): void {
    const rels = this.xml(relsPath(from));
    this.setText(
      relsPath(from),
      splice(
        rels.src,
        rels
          .all("Relationship")
          .filter(
            (r) =>
              r.attr("TargetMode") !== "External" &&
              this.known(resolveTarget(from, r.attr("Target") ?? "")) ===
                this.known(path),
          )
          .map((r) => ({ start: r.start, end: r.end, text: "" })),
      ),
    );
    const types = this.xml(TYPES);
    this.setText(
      TYPES,
      splice(
        types.src,
        types
          .all("Override")
          .filter(
            (o) =>
              o.attr("PartName")?.toLowerCase() === `/${path.toLowerCase()}`,
          )
          .map((o) => ({ start: o.start, end: o.end, text: "" })),
      ),
    );
    this.parts.delete(path.toLowerCase());
  }

  /** The file: untouched parts with the bytes they came with, in the order they came in. */
  async bytes(now: Date): Promise<Uint8Array> {
    const entries: ZipEntry[] = [];
    for (const p of this.parts.values())
      entries.push(p.entry ?? (await packEntry(p.name, p.bytes, now)));
    return writeZip(entries);
  }
}
