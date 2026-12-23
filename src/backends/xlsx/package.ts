/**
 * The OPC package of an .xlsx: its parts by path, parsed on demand. A part
 * that was parsed but serialises to the same text is kept with its original
 * bytes, so `build` returns null when nothing changed and otherwise copies
 * every other part byte for byte.
 */
import { TrackerError } from "@/errors";
import { readZip, writeZip } from "./zip";
import {
  parseXml,
  serializeXml,
  elementChildren,
  attr,
  removeChild,
  type XmlDoc,
} from "./xml";

export const REL_OFFICE_DOCUMENT =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
export const REL_WORKSHEET =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
export const REL_SHARED_STRINGS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings";
export const REL_STYLES =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
export const REL_COMMENTS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
export const REL_VML =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing";
export const REL_THEME =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme";
export const REL_TABLE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/table";
export const REL_CALC_CHAIN =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain";
export const REL_THREADED_COMMENTS =
  "http://schemas.microsoft.com/office/2017/10/relationships/threadedComment";

export const CT_WORKSHEET =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";

const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
const ENCODER = new TextEncoder();

export interface Rel {
  id: string;
  type: string;
  target: string;
}

/** The part a relationship file belongs to: "xl/_rels/workbook.xml.rels" for "xl/workbook.xml". */
export function relsPathOf(part: string): string {
  const slash = part.lastIndexOf("/");
  const dir = slash === -1 ? "" : part.slice(0, slash);
  const file = part.slice(slash + 1);
  return dir === "" ? `_rels/${file}.rels` : `${dir}/_rels/${file}.rels`;
}

/** The path of a target named relative to `basePart` ("../x.xml") or to the package root ("/xl/x.xml"). */
export function resolvePart(basePart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const slash = basePart.lastIndexOf("/");
  const segments = slash === -1 ? [] : basePart.slice(0, slash).split("/");
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") segments.pop();
    else segments.push(seg);
  }
  return segments.join("/");
}

export function parseRels(doc: XmlDoc): Rel[] {
  return elementChildren(doc.root, "Relationship").map((r) => ({
    id: attr(r, "Id") ?? "",
    type: attr(r, "Type") ?? "",
    target: attr(r, "Target") ?? "",
  }));
}

export class Package {
  private readonly parsed = new Map<
    string,
    { doc: XmlDoc; original: string | undefined }
  >();
  private readonly written = new Map<string, Uint8Array>();
  private readonly added = new Map<string, Uint8Array>();
  private readonly removed = new Set<string>();

  constructor(private readonly parts: ReadonlyMap<string, Uint8Array>) {}

  /** Every part path, in archive order, then the parts added in this session. */
  paths(): string[] {
    return [...this.parts.keys(), ...this.added.keys()].filter(
      (p) => !this.removed.has(p),
    );
  }

  has(path: string): boolean {
    if (this.removed.has(path)) return false;
    return (
      this.parts.has(path) || this.added.has(path) || this.parsed.has(path)
    );
  }

  /** The bytes of a part as they stand now (after any change in this session). */
  bytes(path: string): Uint8Array | undefined {
    if (this.removed.has(path)) return undefined;
    return (
      this.added.get(path) ?? this.written.get(path) ?? this.parts.get(path)
    );
  }

  /** The text of a part, decoded as UTF-8. */
  text(path: string): string | undefined {
    const b = this.bytes(path);
    return b === undefined ? undefined : DECODER.decode(b);
  }

  /** The parsed XML of a part (cached; changes to the returned tree are written by `build`). */
  xml(path: string): XmlDoc | undefined {
    const cached = this.parsed.get(path);
    if (cached !== undefined) return cached.doc;
    const text = this.text(path);
    if (text === undefined) return undefined;
    const doc = parseXml(text);
    this.parsed.set(path, { doc, original: text });
    return doc;
  }

  /** Replaces a part's bytes (a non-XML part, or a whole new part). */
  put(path: string, bytes: Uint8Array): void {
    if (this.parts.has(path)) this.written.set(path, bytes);
    else this.added.set(path, bytes);
  }

  /** Drops a part from the package; `build` leaves it out. */
  remove(path: string): void {
    this.removed.add(path);
    this.parsed.delete(path);
    this.written.delete(path);
    this.added.delete(path);
  }

  /** Adds a new XML part. */
  putXml(path: string, doc: XmlDoc): void {
    this.parsed.set(path, { doc, original: undefined });
  }

  /** True when a part would differ from the file read (the same test as `build`, without zipping). */
  changed(): boolean {
    return this.collect().changed;
  }

  /**
   * The rebuilt zip, or null when no part's bytes differ from the file read.
   * Parts that were not changed keep their original bytes.
   */
  build(): Uint8Array | null {
    const { out, changed } = this.collect();
    return changed ? writeZip(out) : null;
  }

  private collect(): { out: Map<string, Uint8Array>; changed: boolean } {
    const out = new Map<string, Uint8Array>();
    let changed = false;
    for (const [path, original] of this.parts) {
      if (this.removed.has(path)) {
        changed = true;
        continue;
      }
      const cached = this.parsed.get(path);
      let bytes = this.written.get(path) ?? original;
      if (cached !== undefined) {
        const text = serializeXml(cached.doc);
        if (text !== cached.original) bytes = ENCODER.encode(text);
      }
      if (bytes !== original && !sameBytes(bytes, original)) changed = true;
      out.set(path, bytes);
    }
    for (const [path, { doc }] of this.parsed) {
      if (this.parts.has(path)) continue;
      out.set(path, ENCODER.encode(serializeXml(doc)));
      changed = true;
    }
    for (const [path, bytes] of this.added) {
      if (!out.has(path)) out.set(path, bytes);
      changed = true;
    }
    return { out, changed };
  }
}

/**
 * Removes the calculation chain (its part, its relationship in the workbook's rels and its content type): Excel
 * rebuilds the chain from the formulas, so a chain that lists stale addresses is dropped rather than moved.
 */
export function dropCalcChain(pkg: Package, wbPart: string): void {
  const rels = pkg.xml(relsPathOf(wbPart));
  if (rels === undefined) return;
  const types = pkg.xml("[Content_Types].xml");
  for (const el of elementChildren(rels.root, "Relationship")) {
    if (attr(el, "Type") !== REL_CALC_CHAIN) continue;
    const part = resolvePart(wbPart, attr(el, "Target") ?? "");
    removeChild(rels.root, el);
    pkg.remove(part);
    if (types === undefined) continue;
    for (const o of elementChildren(types.root, "Override")) {
      if (attr(o, "PartName") === `/${part}`) removeChild(types.root, o);
    }
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Opens the zip of an .xlsx. A file that is not a zip is FileNotExcel. */
export function openPackage(bytes: Uint8Array): Package {
  try {
    return new Package(readZip(bytes));
  } catch {
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  }
}
