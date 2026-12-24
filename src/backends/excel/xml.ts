/**
 * A small lossless XML tree. The worker has no DOMParser, and a save must keep
 * everything it does not understand: attribute values, text, comments and
 * CDATA stay as the raw source, so an untouched element is written back as read.
 */

/** The text is not well-formed XML (or carries a DTD, which no .xlsx has). */
export class XmlError extends Error {}

const ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

export function unescapeXml(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? all;
    const code =
      name[1] === "x" || name[1] === "X"
        ? parseInt(name.slice(2), 16)
        : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

export const escapeText = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const escapeAttr = (s: string): string =>
  escapeText(s)
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;")
    .replace(/\r/g, "&#13;");

/** The name without its namespace prefix. */
const localOf = (name: string): string => name.slice(name.indexOf(":") + 1);

export class XmlElement {
  /** Attributes by qualified name, raw (still escaped). */
  readonly attrs = new Map<string, string>();
  /** Elements, and raw text (text, comments, CDATA, processing instructions). */
  children: (XmlElement | string)[] = [];
  readonly local: string;

  constructor(
    /** The qualified name. */
    readonly name: string,
    attrs?: Record<string, string | number>,
  ) {
    this.local = localOf(name);
    if (attrs) for (const [k, v] of Object.entries(attrs)) this.set(k, v);
  }

  get(name: string): string | undefined {
    const raw = this.attrs.get(name);
    return raw === undefined ? undefined : unescapeXml(raw);
  }

  /** The attribute with this local name, whatever its prefix (`r:id`). */
  getLocal(local: string): string | undefined {
    for (const [k, raw] of this.attrs)
      if (k !== "xmlns" && !k.startsWith("xmlns:") && localOf(k) === local)
        return unescapeXml(raw);
    return undefined;
  }

  set(name: string, value: string | number): void {
    this.attrs.set(name, escapeAttr(String(value)));
  }

  /** Child elements, optionally only those with this local name. */
  elements(local?: string): XmlElement[] {
    const out: XmlElement[] = [];
    for (const c of this.children)
      if (typeof c !== "string" && (local === undefined || c.local === local))
        out.push(c);
    return out;
  }

  child(local: string): XmlElement | undefined {
    for (const c of this.children)
      if (typeof c !== "string" && c.local === local) return c;
    return undefined;
  }

  /** Every element below this one, in document order. */
  *descendants(): Generator<XmlElement> {
    for (const c of this.children)
      if (typeof c !== "string") {
        yield c;
        yield* c.descendants();
      }
  }

  /** The element's own text, unescaped. */
  text(): string {
    let out = "";
    for (const c of this.children) {
      if (typeof c !== "string") continue;
      if (c.startsWith("<![CDATA[")) out += c.slice(9, -3);
      else if (!c.startsWith("<")) out += unescapeXml(c);
    }
    return out;
  }

  setText(value: string): void {
    this.children = value === "" ? [] : [escapeText(value)];
  }

  /** A new element in this one's namespace. */
  make(
    local: string,
    attrs?: Record<string, string | number>,
    children: (XmlElement | string)[] = [],
  ): XmlElement {
    const prefix = this.name.slice(0, this.name.length - this.local.length);
    const el = new XmlElement(prefix + local, attrs);
    el.children = children;
    return el;
  }

  remove(child: XmlElement): void {
    this.children = this.children.filter((c) => c !== child);
  }

  clone(): XmlElement {
    const el = new XmlElement(this.name);
    for (const [k, v] of this.attrs) el.attrs.set(k, v);
    el.children = this.children.map((c) =>
      typeof c === "string" ? c : c.clone(),
    );
    return el;
  }

  write(out: string[]): void {
    let open = "<" + this.name;
    for (const [k, v] of this.attrs) open += ` ${k}="${v}"`;
    if (this.children.length === 0) {
      out.push(open + "/>");
      return;
    }
    out.push(open + ">");
    for (const c of this.children)
      if (typeof c === "string") out.push(c);
      else c.write(out);
    out.push(`</${this.name}>`);
  }

  toString(): string {
    const out: string[] = [];
    this.write(out);
    return out.join("");
  }
}

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Serializes a part; always UTF-8, whatever the source encoding was. */
export const writeXml = (root: XmlElement): Uint8Array =>
  new TextEncoder().encode(DECLARATION + root.toString());

const DECLARED = /^<\?xml[^>]*?\sencoding\s*=\s*["']([\w.-]+)["']/;

/** The encoding a part without a UTF-16 mark names. Some programs say UTF-16 there and write UTF-8. */
function declared(bytes: Uint8Array): string {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const name = DECLARED.exec(start)?.[1] ?? "utf-8";
  return /^utf-?16/i.test(name) ? "utf-8" : name;
}

/** Decodes a part's bytes: UTF-16 when it starts with that mark, else as it declares, UTF-8 by default. */
export function decodeXml(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : declared(bytes);
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new XmlError(`not ${encoding}`); // saving it would lose the letters
  }
}

const ATTR = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const NAME = /[^\s/>]+/y;
const TAG_END = /\s*(\/?)>/y;

function until(xml: string, mark: string, from: number): number {
  const i = xml.indexOf(mark, from);
  if (i < 0) throw new XmlError(`no ${mark}`);
  return i + mark.length;
}

/** The root element; what stands before and after it is not kept. */
export function parseXml(xml: string): XmlElement {
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let at = 0;
  const add = (node: XmlElement | string): void => {
    const top = stack[stack.length - 1];
    if (top !== undefined) top.children.push(node);
    else if (typeof node === "string") {
      if (!node.startsWith("<") && node.trim() !== "")
        throw new XmlError("text outside the root");
    } else if (root !== undefined) throw new XmlError("two roots");
    else root = node;
  };
  while (at < xml.length) {
    const lt = xml.indexOf("<", at);
    if (lt !== at) {
      add(xml.slice(at, lt < 0 ? xml.length : lt));
      if (lt < 0) break;
      at = lt;
    }
    const next = xml[at + 1];
    if (next === "?") {
      const end = until(xml, "?>", at);
      add(xml.slice(at, end));
      at = end;
    } else if (next === "!") {
      const mark = xml.startsWith("<!--", at)
        ? "-->"
        : xml.startsWith("<![CDATA[", at)
          ? "]]>"
          : undefined;
      if (mark === undefined) throw new XmlError("a DTD");
      const end = until(xml, mark, at);
      add(xml.slice(at, end));
      at = end;
    } else if (next === "/") {
      const end = until(xml, ">", at);
      const el = stack.pop();
      if (el === undefined || el.name !== xml.slice(at + 2, end - 1).trim())
        throw new XmlError("unmatched end tag");
      at = end;
    } else {
      NAME.lastIndex = at + 1;
      const name = NAME.exec(xml)?.[0];
      if (name === undefined) throw new XmlError("no tag name");
      const el = new XmlElement(name);
      let p = NAME.lastIndex;
      for (;;) {
        ATTR.lastIndex = p;
        const m = ATTR.exec(xml);
        if (m === null) break;
        el.attrs.set(
          m[1] as string,
          m[2] ?? (m[3] as string).replace(/"/g, "&quot;"),
        );
        p = ATTR.lastIndex;
      }
      TAG_END.lastIndex = p;
      const end = TAG_END.exec(xml);
      if (end === null) throw new XmlError("bad tag");
      add(el);
      if (end[1] === "") stack.push(el);
      at = TAG_END.lastIndex;
    }
  }
  if (stack.length > 0 || root === undefined) throw new XmlError("cut off");
  return root;
}
