// The workbook's table of cell texts. New texts are appended; an existing entry never changes, other cells may use it.
import type { XlsxPackage } from "./package";
import {
  childrenOf,
  isElement,
  localName,
  make,
  setAttr,
  textOf,
  type XmlElement,
} from "./xml";

const PART = "/xl/sharedStrings.xml";
const CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml";
export const REL_BASE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
export const MAIN_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const XML_HEAD =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** The text of an `si` or `is` element: its runs joined, phonetic hints left out. */
export function richText(el: XmlElement): string {
  let out = "";
  for (const n of el.children) {
    if (!isElement(n)) continue;
    const local = localName(n.name);
    if (local === "t") out += textOf(n);
    else if (local === "r")
      for (const t of childrenOf(n, "t")) out += textOf(t);
  }
  return decodeText(out);
}

/** Excel writes a character XML cannot hold as _xHHHH_. */
export const decodeText = (s: string): string =>
  s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );

/** The reverse of `decodeText`, for text a user can type or paste. */
export const encodeText = (s: string): string =>
  s
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
      (c) =>
        `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    );

export class SharedStrings {
  private readonly texts: string[];
  private readonly index = new Map<string, number>();
  private part: string | undefined;

  constructor(
    private readonly pkg: XlsxPackage,
    private readonly workbookPart: string,
  ) {
    this.part = pkg
      .rels(workbookPart)
      .find((r) => r.type === "sharedStrings" && !r.external)?.target;
    const root = this.root();
    const items = root === undefined ? [] : childrenOf(root, "si");
    this.texts = items.map(richText);
    // Only plain entries are reused, so a typed text never takes over someone's bold run.
    items.forEach((si, i) => {
      const only = si.children.filter(isElement);
      const text = this.texts[i] ?? "";
      if (
        only.length === 1 &&
        localName((only[0] as XmlElement).name) === "t" &&
        !this.index.has(text)
      )
        this.index.set(text, i);
    });
  }

  private root(): XmlElement | undefined {
    return this.part === undefined ? undefined : this.pkg.xml(this.part)?.root;
  }

  get(i: number): string {
    return this.texts[i] ?? "";
  }

  /** The index of `text`, added when it is new. */
  add(text: string): number {
    const known = this.index.get(text);
    if (known !== undefined) return known;
    if (this.root() === undefined) {
      this.pkg.put(
        PART,
        `${XML_HEAD}<sst xmlns="${MAIN_NS}"></sst>`,
        CONTENT_TYPE,
      );
      this.pkg.addRel(this.workbookPart, `${REL_BASE}sharedStrings`, PART);
      this.part = PART;
    }
    const root = this.root() as XmlElement;
    root.children.push(
      make(root, "si", {}, [
        make(root, "t", { "xml:space": "preserve" }, [
          { text: encodeText(text) },
        ]),
      ]),
    );
    const i = this.texts.push(text) - 1;
    this.index.set(text, i);
    // Both counts are optional, and `count` would have to follow every cell of every sheet.
    setAttr(root, "count", null);
    setAttr(root, "uniqueCount", null);
    this.pkg.touch(this.part as string);
    return i;
  }
}
