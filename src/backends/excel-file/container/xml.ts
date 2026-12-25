/**
 * A tree of XML that writes back what it read. Markup we do not model (comments,
 * CDATA, processing instructions, text) is kept as raw strings, so an unchanged
 * part serialises to the same text it was parsed from.
 */

export interface XmlElement {
  name: string;
  /** Attribute name and raw value, quotes included, in document order. */
  attrs: [name: string, raw: string][];
  /** A string is raw markup between tags: escaped text, CDATA, a comment or a processing instruction. */
  children: XmlNode[];
}

export type XmlNode = XmlElement | string;

export interface XmlDocument {
  /** Everything before the root element: declaration, comments, whitespace. */
  before: string;
  root: XmlElement;
  /** Everything after the root element. */
  after: string;
}

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XmlError";
  }
}

const LT = 60;
const GT = 62;
const SLASH = 47;
const EQUALS = 61;
const QUOTE_DOUBLE = 34;
const QUOTE_SINGLE = 39;
const BANG = 33;
const QUESTION = 63;
const SPACE = 32;
const HASH = 35;

function isSpace(c: number): boolean {
  return c === SPACE || c === 9 || c === 10 || c === 13;
}

/** A character that ends a tag or attribute name. */
function endsName(c: number): boolean {
  return (
    c <= SPACE ||
    c === EQUALS ||
    c === SLASH ||
    c === GT ||
    c === LT ||
    c === QUOTE_DOUBLE ||
    c === QUOTE_SINGLE
  );
}

function skipSpace(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Replaces the entity and character references of a raw string; unknown ones stay as written. */
function decode(raw: string): string {
  if (raw.indexOf("&") < 0) return raw;
  let out = "";
  let i = 0;
  for (;;) {
    const amp = raw.indexOf("&", i);
    if (amp < 0) break;
    const semi = raw.indexOf(";", amp);
    if (semi < 0) break;
    const name = raw.slice(amp + 1, semi);
    let value: string | undefined;
    if (name.charCodeAt(0) === HASH) {
      // "#": a character reference, decimal or hex.
      const hex = name.charCodeAt(1) === 120; // "x"
      const digits = name.slice(hex ? 2 : 1);
      const code = digits ? Number.parseInt(digits, hex ? 16 : 10) : Number.NaN;
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff)
        value = String.fromCodePoint(code);
    } else {
      value = ENTITIES[name];
    }
    out += raw.slice(i, amp) + (value ?? raw.slice(amp, semi + 1));
    i = semi + 1;
  }
  return out + raw.slice(i);
}

/** Text of a raw attribute value (quotes included): whitespace becomes spaces, references are decoded. */
function decodeAttr(raw: string): string {
  return decode(raw.slice(1, -1).replace(/[\t\n\r]/g, " "));
}

/** Parses one document. A single forward scan; no regular expression over the whole text. */
export function parseXml(text: string): XmlDocument {
  let before = "";
  let after = "";
  let root: XmlElement | undefined;
  let rootClosed = false;
  const stack: XmlElement[] = [];

  // Prolog and epilog markup is kept as text; inside the root it becomes a child node.
  const emit = (raw: string): void => {
    const top = stack.at(-1);
    if (top) top.children.push(raw);
    else if (root) after += raw;
    else before += raw;
  };

  let pos = 0;
  while (pos < text.length) {
    const lt = text.indexOf("<", pos);
    const stop = lt < 0 ? text.length : lt;
    if (stop > pos) {
      const data = text.slice(pos, stop);
      if (stack.length > 0) emit(data);
      else {
        for (let i = 0; i < data.length; i++) {
          if (!isSpace(data.charCodeAt(i)))
            throw new XmlError("text outside the root element");
        }
        emit(data);
      }
    }
    if (lt < 0) break;
    pos = lt;

    const kind = text.charCodeAt(lt + 1);
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end < 0) throw new XmlError("unclosed comment");
      emit(text.slice(lt, end + 3));
      pos = end + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      if (stack.length === 0)
        throw new XmlError("CDATA outside the root element");
      const end = text.indexOf("]]>", lt + 9);
      if (end < 0) throw new XmlError("unclosed CDATA");
      emit(text.slice(lt, end + 3));
      pos = end + 3;
    } else if (kind === QUESTION) {
      const end = text.indexOf("?>", lt + 2);
      if (end < 0) throw new XmlError("unclosed processing instruction");
      emit(text.slice(lt, end + 2));
      pos = end + 2;
    } else if (kind === BANG) {
      throw new XmlError(
        "declarations other than comments and CDATA are not supported",
      );
    } else if (kind === SLASH) {
      const gt = text.indexOf(">", lt + 2);
      if (gt < 0) throw new XmlError("unclosed end tag");
      const name = text.slice(lt + 2, gt).trim();
      const open = stack.pop();
      if (!open || open.name !== name)
        throw new XmlError(`unbalanced end tag </${name}>`);
      // An empty element written as a pair keeps one empty text child, so it is
      // not written back as a self-closing tag.
      if (open.children.length === 0) open.children.push("");
      if (stack.length === 0) rootClosed = true;
      pos = gt + 1;
    } else {
      if (rootClosed) throw new XmlError("a second root element");
      const parsed = parseStartTag(text, lt);
      const parent = stack.at(-1);
      if (parent) parent.children.push(parsed.element);
      else root = parsed.element;
      if (!parsed.selfClosing) stack.push(parsed.element);
      else if (stack.length === 0) rootClosed = true;
      pos = parsed.end;
    }
  }

  if (stack.length > 0)
    throw new XmlError(`unclosed element <${stack.at(-1)?.name ?? ""}>`);
  if (!root) throw new XmlError("no root element");
  return { before, root, after };
}

function parseStartTag(
  text: string,
  lt: number,
): { element: XmlElement; selfClosing: boolean; end: number } {
  let i = lt + 1;
  const nameStart = i;
  while (i < text.length && !endsName(text.charCodeAt(i))) i++;
  const name = text.slice(nameStart, i);
  if (!name) throw new XmlError("a tag has no name");
  const attrs: [string, string][] = [];
  for (;;) {
    i = skipSpace(text, i);
    if (i >= text.length) throw new XmlError(`unclosed start tag <${name}>`);
    const c = text.charCodeAt(i);
    if (c === GT) {
      i++;
      return {
        element: { name, attrs, children: [] },
        selfClosing: false,
        end: i,
      };
    }
    if (c === SLASH) {
      if (text.charCodeAt(i + 1) !== GT)
        throw new XmlError(`bad tag <${name}>`);
      return {
        element: { name, attrs, children: [] },
        selfClosing: true,
        end: i + 2,
      };
    }
    const attrStart = i;
    while (i < text.length && !endsName(text.charCodeAt(i))) i++;
    const attrName = text.slice(attrStart, i);
    if (!attrName) throw new XmlError(`bad attribute in <${name}>`);
    i = skipSpace(text, i);
    if (text.charCodeAt(i) !== EQUALS)
      throw new XmlError(`attribute ${attrName} has no value`);
    i = skipSpace(text, i + 1);
    const quote = text.charCodeAt(i);
    if (quote !== QUOTE_DOUBLE && quote !== QUOTE_SINGLE)
      throw new XmlError(`attribute ${attrName} is not quoted`);
    const close = text.indexOf(String.fromCharCode(quote), i + 1);
    if (close < 0) throw new XmlError(`unclosed attribute ${attrName}`);
    if (attrs.some(([n]) => n === attrName))
      throw new XmlError(`duplicate attribute ${attrName}`);
    attrs.push([attrName, text.slice(i, close + 1)]);
    i = close + 1;
  }
}

export function serializeXml(doc: XmlDocument): string {
  return doc.before + serializeElement(doc.root) + doc.after;
}

function serializeElement(el: XmlElement): string {
  let s = "<" + el.name;
  for (const [name, raw] of el.attrs) s += " " + name + "=" + raw;
  if (el.children.length === 0) return s + "/>";
  s += ">";
  for (const child of el.children)
    s += typeof child === "string" ? child : serializeElement(child);
  return s + "</" + el.name + ">";
}

export const isElement = (n: XmlNode): n is XmlElement => typeof n !== "string";

export function localName(name: string): string {
  return name.slice(name.indexOf(":") + 1);
}

export function prefixOf(name: string): string {
  const colon = name.indexOf(":");
  return colon < 0 ? "" : name.slice(0, colon + 1);
}

export function attr(el: XmlElement, name: string): string | undefined {
  const found = el.attrs.find(([n]) => n === name);
  return found ? decodeAttr(found[1]) : undefined;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

export function escapeXml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);
}

/** Escapes an attribute value. Line breaks and tabs become references, so they survive the reader's whitespace rule. */
function quoteAttr(value: string): string {
  const escaped = escapeXml(value).replace(
    /[\t\n\r]/g,
    (c) => `&#${c.charCodeAt(0)};`,
  );
  return `"${escaped}"`;
}

export function setAttr(
  el: XmlElement,
  name: string,
  value: string | undefined,
): void {
  const at = el.attrs.findIndex(([n]) => n === name);
  if (value === undefined) {
    if (at >= 0) el.attrs.splice(at, 1);
    return;
  }
  if (at >= 0) el.attrs[at] = [name, quoteAttr(value)];
  else el.attrs.push([name, quoteAttr(value)]);
}

export function child(el: XmlElement, local: string): XmlElement | undefined {
  for (const n of el.children) {
    if (isElement(n) && localName(n.name) === local) return n;
  }
  return undefined;
}

export function childrenOf(el: XmlElement, local: string): XmlElement[] {
  return el.children.filter(
    (n): n is XmlElement => isElement(n) && localName(n.name) === local,
  );
}

export function descendants(el: XmlElement, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (node: XmlElement): void => {
    for (const n of node.children) {
      if (!isElement(n)) continue;
      if (localName(n.name) === local) out.push(n);
      walk(n);
    }
  };
  walk(el);
  return out;
}

/** The decoded text directly inside the element: CDATA included, comments and processing instructions skipped. */
export function textOf(el: XmlElement): string {
  let out = "";
  for (const n of el.children) {
    if (typeof n !== "string") continue;
    if (n.startsWith("<![CDATA[")) out += n.slice(9, -3);
    else if (!n.startsWith("<!--") && !n.startsWith("<?")) out += decode(n);
  }
  return out;
}

/** Replaces the children with one escaped text node. */
export function setText(el: XmlElement, text: string): void {
  el.children = [escapeXml(text)];
}

export function element(
  name: string,
  attrs: Record<string, string> = {},
  children: XmlNode[] = [],
): XmlElement {
  return {
    name,
    attrs: Object.entries(attrs).map(([n, v]) => [n, quoteAttr(v)]),
    children,
  };
}
