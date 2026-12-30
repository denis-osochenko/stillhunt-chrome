/**
 * A small XML tree for workbook parts. Names keep their prefixes, attributes
 * their order and all text its original escapes, so a part that is parsed and
 * written back means exactly what it did.
 */
import { unreadable } from "./errors";

/** Comments, processing instructions and CDATA, kept as written. */
export interface RawNode {
  raw: string;
}
export type XmlNode = XmlElement | RawNode | string;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decode(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&([^;]*);/g, (_, name: string) => {
    if (name.startsWith("#")) {
      const code =
        name[1] === "x" || name[1] === "X"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff)
        throw unreadable("Bad character reference.");
      return String.fromCodePoint(code);
    }
    const ch = ENTITIES[name];
    if (ch === undefined) throw unreadable(`Unknown entity ${name}.`);
    return ch;
  });
}

/** Characters XML 1.0 has no way to write; a cell escapes them as _xHHHH_ first. */
const ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

export function encode(text: string): string {
  return text
    .replace(ILLEGAL, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;");
}

const encodeAttr = (text: string): string =>
  encode(text).replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");

const prefixOf = (name: string): string => {
  const i = name.indexOf(":");
  return i < 0 ? "" : name.slice(0, i + 1);
};

export class XmlElement {
  children: XmlNode[] = [];
  /** Raw (still escaped) attribute values by qualified name. */
  private readonly attrs: Map<string, string>;

  constructor(
    readonly name: string,
    attrs?: Map<string, string>,
  ) {
    this.attrs = attrs ?? new Map<string, string>();
  }

  get local(): string {
    return this.name.slice(prefixOf(this.name).length);
  }

  get prefix(): string {
    return prefixOf(this.name);
  }

  get(name: string): string | undefined {
    const raw = this.attrs.get(name);
    return raw === undefined ? undefined : decode(raw);
  }

  /** The value of the prefixed attribute with this local name, such as `r:id`. */
  getPrefixed(local: string): string | undefined {
    for (const name of this.attrs.keys())
      if (name.endsWith(`:${local}`) && !name.startsWith("xmlns:"))
        return this.get(name);
    return undefined;
  }

  int(name: string): number | undefined {
    const v = this.get(name);
    if (v === undefined) return undefined;
    const n = Number(v);
    return Number.isInteger(n) ? n : undefined;
  }

  /** An xsd:boolean attribute. */
  flag(name: string): boolean {
    const v = this.get(name);
    return v === "1" || v === "true";
  }

  set(name: string, value: string | number): this {
    this.attrs.set(name, encodeAttr(String(value)));
    return this;
  }

  unset(name: string): void {
    this.attrs.delete(name);
  }

  attrNames(): string[] {
    return [...this.attrs.keys()];
  }

  elements(): XmlElement[] {
    return this.children.filter((c) => c instanceof XmlElement);
  }

  /** Children with this local name and this element's own prefix. */
  all(local: string): XmlElement[] {
    const name = this.prefix + local;
    return this.elements().filter((c) => c.name === name);
  }

  first(local: string): XmlElement | undefined {
    const name = this.prefix + local;
    return this.children.find(
      (c): c is XmlElement => c instanceof XmlElement && c.name === name,
    );
  }

  /** Every element below this one with the local name, whatever its prefix. */
  *descendants(local: string): Generator<XmlElement> {
    for (const c of this.children)
      if (c instanceof XmlElement) {
        if (c.local === local) yield c;
        yield* c.descendants(local);
      }
  }

  text(): string {
    let out = "";
    for (const c of this.children) {
      if (typeof c === "string") out += decode(c);
      else if (!(c instanceof XmlElement) && c.raw.startsWith("<![CDATA["))
        out += c.raw.slice(9, -3);
    }
    return out;
  }

  setText(text: string): this {
    this.children = text === "" ? [] : [encode(text)];
    return this;
  }

  /** A new element with this element's prefix; not added. */
  make(local: string, attrs: Record<string, string | number> = {}): XmlElement {
    const el = new XmlElement(this.prefix + local);
    for (const [k, v] of Object.entries(attrs)) el.set(k, v);
    return el;
  }

  add(child: XmlElement): XmlElement {
    this.children.push(child);
    return child;
  }

  remove(child: XmlElement): void {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
  }

  /** Adds `child` where `order` (local names in schema order) puts it: before the first later sibling. */
  insertInOrder(child: XmlElement, order: readonly string[]): XmlElement {
    const rank = order.indexOf(child.local);
    const at = this.children.findIndex(
      (c) => c instanceof XmlElement && order.indexOf(c.local) > rank,
    );
    if (at < 0) this.children.push(child);
    else this.children.splice(at, 0, child);
    return child;
  }

  clone(): XmlElement {
    const copy = new XmlElement(this.name, new Map(this.attrs));
    copy.children = this.children.map((c) =>
      c instanceof XmlElement ? c.clone() : c,
    );
    return copy;
  }

  write(out: string[]): void {
    out.push("<", this.name);
    for (const [k, v] of this.attrs) out.push(" ", k, '="', v, '"');
    if (this.children.length === 0) {
      out.push("/>");
      return;
    }
    out.push(">");
    for (const c of this.children) {
      if (typeof c === "string") out.push(c);
      else if (c instanceof XmlElement) c.write(out);
      else out.push(c.raw);
    }
    out.push("</", this.name, ">");
  }

  toString(): string {
    const out: string[] = [];
    this.write(out);
    return out.join("");
  }
}

export interface XmlDocument {
  /** What stands before and after the root element: comments and instructions, without the XML declaration. */
  before: string;
  root: XmlElement;
  after: string;
}

export const XML_DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export function writeXml(doc: XmlDocument): string {
  const out = [XML_DECLARATION, doc.before];
  doc.root.write(out);
  out.push(doc.after);
  return out.join("");
}

const NAME_END = /[\s=/>]/g;
const SPACE = /\s/;

function endOf(text: string, mark: string, from: number): number {
  const i = text.indexOf(mark, from);
  if (i < 0) throw unreadable("The XML is cut short.");
  return i;
}

function nameEnd(text: string, from: number): number {
  NAME_END.lastIndex = from;
  const m = NAME_END.exec(text);
  if (m === null || m.index === from) throw unreadable("Bad XML name.");
  return m.index;
}

/** Reads the start tag at `at` (a "<"); returns the element, the index after it and whether it is closed. */
function startTag(
  text: string,
  at: number,
): { el: XmlElement; next: number; closed: boolean } {
  let i = nameEnd(text, at + 1);
  const name = text.slice(at + 1, i);
  const attrs = new Map<string, string>();
  for (;;) {
    while (SPACE.test(text[i] ?? "")) i++;
    const ch = text[i];
    if (ch === ">")
      return { el: new XmlElement(name, attrs), next: i + 1, closed: false };
    if (ch === "/" && text[i + 1] === ">")
      return { el: new XmlElement(name, attrs), next: i + 2, closed: true };
    if (ch === undefined) throw unreadable("The XML is cut short.");
    const end = nameEnd(text, i);
    const attr = text.slice(i, end);
    i = end;
    while (SPACE.test(text[i] ?? "")) i++;
    if (text[i] !== "=") throw unreadable("Bad XML attribute.");
    i++;
    while (SPACE.test(text[i] ?? "")) i++;
    const quote = text[i];
    if (quote !== '"' && quote !== "'") throw unreadable("Bad XML attribute.");
    const close = endOf(text, quote, i + 1);
    const raw = text.slice(i + 1, close);
    if (attrs.has(attr) || raw.includes("<"))
      throw unreadable("Bad XML attribute.");
    attrs.set(attr, quote === "'" ? raw.replace(/"/g, "&quot;") : raw);
    i = close + 1;
  }
}

export function parseXml(text: string): XmlDocument {
  let before = "";
  let after = "";
  let root: XmlElement | undefined;
  const stack: XmlElement[] = [];
  let i = 0;
  while (i < text.length) {
    const top = stack[stack.length - 1];
    if (text[i] !== "<") {
      const next = text.indexOf("<", i);
      const end = next < 0 ? text.length : next;
      const raw = text.slice(i, end);
      if (top !== undefined) top.children.push(raw);
      else if (raw.trim() !== "")
        throw unreadable("Text outside the XML root.");
      i = end;
      continue;
    }
    if (text.startsWith("</", i)) {
      const end = endOf(text, ">", i);
      if (top === undefined || text.slice(i + 2, end).trimEnd() !== top.name)
        throw unreadable("The XML tags do not match.");
      stack.pop();
      i = end + 1;
      continue;
    }
    if (text[i + 1] === "!" || text[i + 1] === "?") {
      const mark = text.startsWith("<!--", i)
        ? "-->"
        : text.startsWith("<![CDATA[", i)
          ? "]]>"
          : text[i + 1] === "?"
            ? "?>"
            : null;
      if (mark === null) throw unreadable("Document types are not allowed.");
      const end = endOf(text, mark, i) + mark.length;
      const raw = text.slice(i, end);
      if (top !== undefined) top.children.push({ raw });
      else if (root !== undefined) after += raw;
      else if (!raw.startsWith("<?xml ")) before += raw;
      i = end;
      continue;
    }
    const tag = startTag(text, i);
    if (top !== undefined) top.children.push(tag.el);
    else if (root === undefined) root = tag.el;
    else throw unreadable("The XML has two roots.");
    if (!tag.closed) stack.push(tag.el);
    i = tag.next;
  }
  if (root === undefined || stack.length > 0)
    throw unreadable("The XML is cut short.");
  return { before, root, after };
}
