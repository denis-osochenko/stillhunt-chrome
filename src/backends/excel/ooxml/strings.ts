/** The shared strings of a workbook (excel LLD §2). */
import { TrackerError } from "@/errors";
import type { Parts } from "./parts";
import {
  attr,
  child,
  childrenOf,
  localName,
  make,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

const CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml";
/** What a cell of Excel can hold. */
const MAX_TEXT = 32767;

/** `_x000D_` stands for a character (ECMA-376 part 1, 22.9.2.19). */
export function decodeEscapes(text: string): string {
  return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

export function encodeEscapes(text: string): string {
  return text
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,
      (c) =>
        `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    );
}

/** The text of an `si` or `is`: its own `t` and those of its runs, without the phonetic ones. */
export function richText(el: XmlElement): string {
  let out = "";
  for (const node of childrenOf(el)) {
    const local = localName(node);
    const t =
      local === "t" ? node : local === "r" ? child(node, "t") : undefined;
    if (t) out += textOf(t);
  }
  return decodeEscapes(out);
}

export class Strings {
  private texts?: string[];
  /** Index of each entry without formatting, which a new cell may share. */
  private readonly plain = new Map<string, number>();
  private path: string | undefined;
  private readonly parts: Parts;
  private readonly workbook: string;

  constructor(parts: Parts, workbook: string) {
    this.parts = parts;
    this.workbook = workbook;
  }

  private load(): string[] {
    if (this.texts) return this.texts;
    this.path = this.parts.related(this.workbook, "sharedStrings")[0]?.path;
    const items = this.path
      ? childrenOf(this.parts.xml(this.path).root, "si")
      : [];
    this.texts = items.map((si, i) => {
      const text = richText(si);
      if (!child(si, "r") && !this.plain.has(text)) this.plain.set(text, i);
      return text;
    });
    return this.texts;
  }

  get(index: number): string | undefined {
    return this.load()[index];
  }

  private create(): string {
    const folder = this.workbook.slice(0, this.workbook.lastIndexOf("/") + 1);
    let path = `${folder}sharedStrings.xml`;
    for (let n = 1; this.parts.has(path); n++)
      path = `${folder}sharedStrings${n}.xml`;
    // The namespace of the workbook itself, which differs in a "strict" file.
    const { root } = this.parts.xml(this.workbook);
    const prefix = root.name.includes(":") ? root.name.split(":")[0] : "";
    const ns = attr(root, prefix ? `xmlns:${prefix}` : "xmlns") ?? "";
    this.parts.add(
      path,
      CONTENT_TYPE,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${ns}" count="0" uniqueCount="0"/>`,
    );
    this.parts.relate(this.workbook, "sharedStrings", path);
    return path;
  }

  /** `count` is the number of cells that use the table. */
  private count(root: XmlElement, by: number): void {
    const count = attr(root, "count");
    if (count !== undefined)
      setAttr(root, "count", String(Math.max(0, Number(count) + by)));
  }

  /** The index for one more cell holding `text`. */
  add(text: string): number {
    if (text.length > MAX_TEXT)
      throw new TrackerError(
        "BadRequest",
        "A cell of an Excel file holds at most 32,767 characters.",
      );
    const texts = this.load();
    this.path ??= this.create();
    const { root } = this.parts.change(this.path);
    this.count(root, 1);
    const found = this.plain.get(text);
    if (found !== undefined) return found;
    const t = make(root, "t");
    setText(t, encodeEscapes(text));
    // Before an extLst, which comes last.
    const items = childrenOf(root, "si");
    const last = items.at(-1);
    const at = last ? root.children.indexOf(last) + 1 : 0;
    root.children.splice(at, 0, make(root, "si", {}, [t]));
    const index = texts.push(text) - 1;
    this.plain.set(text, index);
    setAttr(root, "uniqueCount", String(texts.length));
    return index;
  }

  /** One cell less uses the table; the entry itself stays. */
  release(): void {
    this.load();
    if (this.path) this.count(this.parts.change(this.path).root, -1);
  }
}
