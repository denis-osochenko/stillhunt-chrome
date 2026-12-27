/**
 * A lossless XML tree (Excel storage HLD §2 E4): every node keeps its own source text, so whatever is not
 * changed is written back exactly as it was. Element names are compared without their prefix.
 */
import { unreadable } from "./problem";

/** Text, a comment, a CDATA section or a processing instruction, as in the source. */
export type XmlNode = XmlElement | string;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decode(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(
    /&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi,
    (all, hex, dec, name) => {
      if (name !== undefined)
        return ENTITIES[name as string] ?? (all as string);
      const code = hex ? parseInt(hex as string, 16) : Number(dec);
      return code <= 0x10ffff ? String.fromCodePoint(code) : (all as string);
    },
  );
}

const CODES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};

export const encodeText = (s: string): string =>
  s.replace(/[&<>\r]/g, (c) => CODES[c] as string);
const encodeAttribute = (s: string): string =>
  s.replace(/[&<>"\t\n\r]/g, (c) => CODES[c] as string);

const localName = (tag: string): string => tag.slice(tag.indexOf(":") + 1);

const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export class XmlElement {
  readonly name: string;

  constructor(
    /** The name with its prefix. */
    readonly tag: string,
    /** Everything between the name and `>` (or `/>`), as in the source. */
    private attributes = "",
    readonly children: XmlNode[] = [],
  ) {
    this.name = localName(tag);
  }

  attr(name: string): string | undefined {
    if (!this.attributes.includes(name)) return undefined;
    for (const m of this.attributes.matchAll(ATTRIBUTE))
      if (m[1] === name) return decode(m[2] ?? m[3] ?? "");
    return undefined;
  }

  /** The value of an attribute with any prefix, such as `r:id`. */
  prefixed(name: string): string | undefined {
    for (const m of this.attributes.matchAll(ATTRIBUTE)) {
      const full = m[1] as string;
      if (full.includes(":") && localName(full) === name)
        return decode(m[2] ?? m[3] ?? "");
    }
    return undefined;
  }

  /** Changes an attribute found by `prefixed`. */
  setPrefixed(name: string, value: string): this {
    for (const m of this.attributes.matchAll(ATTRIBUTE)) {
      const full = m[1] as string;
      if (full.includes(":") && localName(full) === name)
        return this.set(full, value);
    }
    return this;
  }

  /** Sets an attribute, or removes it with `null`; the others stay as they are. */
  set(name: string, value: string | number | null): this {
    const text = value === null ? null : encodeAttribute(String(value));
    for (const m of this.attributes.matchAll(ATTRIBUTE)) {
      if (m[1] !== name) continue;
      const end = m.index + m[0].length;
      const start =
        text === null ? this.attributes.slice(0, m.index).trimEnd() : null;
      this.attributes =
        start === null
          ? `${this.attributes.slice(0, m.index)}${name}="${text}"${this.attributes.slice(end)}`
          : start + this.attributes.slice(end);
      return this;
    }
    if (text !== null)
      this.attributes = `${this.attributes.trimEnd()} ${name}="${text}"`;
    return this;
  }

  elements(): XmlElement[] {
    return this.children.filter((c): c is XmlElement => typeof c !== "string");
  }

  all(name: string): XmlElement[] {
    return this.elements().filter((c) => c.name === name);
  }

  first(name: string): XmlElement | undefined {
    for (const c of this.children)
      if (typeof c !== "string" && c.name === name) return c;
    return undefined;
  }

  /** Every element below this one, in document order. */
  *deep(): Generator<XmlElement> {
    for (const c of this.children)
      if (typeof c !== "string") {
        yield c;
        yield* c.deep();
      }
  }

  /** The text directly inside. */
  get text(): string {
    let out = "";
    for (const c of this.children) {
      if (typeof c !== "string") continue;
      if (c.startsWith("<![CDATA[")) out += c.slice(9, -3);
      else if (!c.startsWith("<")) out += decode(c);
    }
    return out;
  }

  set text(value: string) {
    this.children.splice(0, this.children.length, encodeText(value));
  }

  /** A new element in this one's namespace, not added yet. */
  make(
    name: string,
    attributes: Record<string, string | number> = {},
  ): XmlElement {
    const prefix = this.tag.slice(0, this.tag.length - this.name.length);
    const el = new XmlElement(prefix + name);
    for (const [k, v] of Object.entries(attributes)) el.set(k, v);
    return el;
  }

  /** Adds a child in its place by `order`, the sequence of names the format fixes; names outside it count as last. */
  put(child: XmlElement, order: readonly string[]): XmlElement {
    const place = (e: XmlElement): number => {
      const i = order.indexOf(e.name);
      return i < 0 ? order.length : i;
    };
    const next = this.children.findIndex(
      (c) => typeof c !== "string" && place(c) > place(child),
    );
    this.children.splice(next < 0 ? this.children.length : next, 0, child);
    return child;
  }

  remove(child: XmlElement): void {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
  }

  clone(): XmlElement {
    return new XmlElement(
      this.tag,
      this.attributes,
      this.children.map((c) => (typeof c === "string" ? c : c.clone())),
    );
  }

  write(out: string[]): void {
    if (this.children.length === 0) {
      out.push("<", this.tag, this.attributes, "/>");
      return;
    }
    out.push("<", this.tag, this.attributes, ">");
    for (const c of this.children)
      if (typeof c === "string") out.push(c);
      else c.write(out);
    out.push("</", this.tag, ">");
  }
}

export interface XmlDocument {
  /** What stands before the root element: declaration, comments. */
  prolog: string;
  root: XmlElement;
}

/** The index of the `>` that ends the tag starting before `from`; a `>` inside quotes does not count. */
function tagEnd(s: string, from: number): number {
  let quote = 0;
  for (let i = from; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote !== 0) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 62) return i;
  }
  throw unreadable();
}

const after = (s: string, end: string, from: number): number => {
  const i = s.indexOf(end, from);
  if (i < 0) throw unreadable();
  return i + end.length;
};

export function parseXml(s: string): XmlDocument {
  let root: XmlElement | undefined;
  let prolog = "";
  const open: XmlElement[] = [];
  let p = 0;
  while (p < s.length) {
    const top = open[open.length - 1];
    if (root !== undefined && top === undefined) break;
    let next = s.indexOf("<", p);
    if (next < 0) next = s.length;
    if (next === p) {
      if (s.startsWith("<!--", p)) next = after(s, "-->", p);
      else if (s.startsWith("<![CDATA[", p)) next = after(s, "]]>", p);
      else if (s.startsWith("<?", p)) next = after(s, "?>", p);
      else if (s.startsWith("<!", p))
        throw unreadable(); // a document type: never in a workbook, and a way to hide text
      else if (s.startsWith("</", p)) {
        const end = tagEnd(s, p);
        if (top?.tag !== s.slice(p + 2, end).trim()) throw unreadable();
        open.pop();
        p = end + 1;
        continue;
      } else {
        const end = tagEnd(s, p);
        const empty = s.charCodeAt(end - 1) === 47;
        const inner = s.slice(p + 1, empty ? end - 1 : end);
        const space = inner.search(/\s/);
        const el = new XmlElement(
          space < 0 ? inner : inner.slice(0, space),
          space < 0 ? "" : inner.slice(space),
        );
        if (el.name === "") throw unreadable();
        if (top) top.children.push(el);
        else root = el;
        if (!empty) open.push(el);
        p = end + 1;
        continue;
      }
    }
    const raw = s.slice(p, next);
    if (top) top.children.push(raw);
    else prolog += raw;
    p = next;
  }
  if (root === undefined || open.length > 0) throw unreadable();
  return { prolog, root };
}

export function writeXml(doc: XmlDocument): string {
  const out = [doc.prolog];
  doc.root.write(out);
  return out.join("");
}

/** The text of a part: UTF-8, or UTF-16 with a byte order mark. */
export function decodeBytes(b: Uint8Array): string {
  const encoding =
    b[0] === 0xff && b[1] === 0xfe
      ? "utf-16le"
      : b[0] === 0xfe && b[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  const s = new TextDecoder(encoding).decode(b);
  // It is written back as UTF-8.
  return encoding === "utf-8"
    ? s
    : s.replace(/^(<\?xml[^>]*encoding=["'])[^"']+/i, "$1UTF-8");
}
