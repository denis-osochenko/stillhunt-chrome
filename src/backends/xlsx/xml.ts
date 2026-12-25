// A lossless XML tree for the parts of an .xlsx file (Excel HLD §7): what we
// do not understand is kept and written back. No DOMParser in a service worker.

export interface XmlElement {
  name: string; // as written, with prefix
  attrs: XmlAttr[];
  children: XmlNode[];
}
export interface XmlAttr {
  name: string;
  value: string; // unescaped
}
export type XmlNode = XmlElement | { text: string } | { raw: string }; // raw: comment, CDATA, PI
export interface XmlDocument {
  before: string;
  root: XmlElement;
  after: string;
}
export class XmlError extends Error {}
/** Sound, but more than the worker has memory for. */
export class TooLargeError extends XmlError {}

// Far above anything a workbook holds; keeps the tree walks off the stack limit.
const MAX_DEPTH = 1000;
// About 50,000 rows of ten cells. A file of some kilobytes can inflate to far more.
const MAX_ELEMENTS = 1_000_000;
const ILLEGAL = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const NAME = /[\p{L}_:][\p{L}\p{M}\p{N}_:.\-\u00B7]*/uy;
const SPACE = /[ \t\r\n]*/y;
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};

const lineEnds = (s: string): string => s.replace(/\r\n?/g, "\n");

function reference(body: string): string {
  const numeric = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(body);
  if (!numeric) {
    const named = Object.hasOwn(ENTITIES, body) ? ENTITIES[body] : undefined;
    if (named === undefined) throw new XmlError(`Unknown entity &${body};`);
    return named;
  }
  const code = numeric[1] ? parseInt(numeric[1], 16) : Number(numeric[2]);
  const char = code <= 0x10ffff ? String.fromCodePoint(code) : "\0";
  if (ILLEGAL.test(char)) throw new XmlError(`Illegal character &${body};`);
  return char;
}

function unescape(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&([^&;]*)(;?)/g, (_, body: string, end: string) => {
    if (!end) throw new XmlError("A bare & in the XML");
    return reference(body);
  });
}

/** The end of the comment, CDATA section or PI that starts at `at`, or -1 if none starts there. */
function rawEnd(s: string, at: number): number {
  const close = (mark: string, from: number): number => {
    const end = s.indexOf(mark, from);
    if (end < 0) throw new XmlError(`Missing ${mark}`);
    return end + mark.length;
  };
  if (s.startsWith("<!--", at)) {
    const end = close("--", at + 4);
    if (s[end] !== ">") throw new XmlError("-- inside a comment");
    return end + 1;
  }
  if (s.startsWith("<![CDATA[", at)) return close("]]>", at + 9);
  if (s.startsWith("<?", at)) return close("?>", at + 2);
  if (s.startsWith("<!", at)) throw new XmlError("A DOCTYPE is not allowed");
  return -1;
}

/** Only white space, comments and PIs may stand around the root. */
function skipMisc(s: string, from: number): number {
  let at = from;
  for (;;) {
    SPACE.lastIndex = at;
    SPACE.exec(s);
    at = SPACE.lastIndex;
    if (s.startsWith("<![CDATA[", at)) throw new XmlError("Text outside root");
    const end = s[at] === "<" ? rawEnd(s, at) : -1;
    if (end < 0) return at;
    if (/^<\?xml[\s?]/i.test(s.slice(at, at + 6)) && at !== s.indexOf("<"))
      throw new XmlError("A misplaced XML declaration");
    at = end;
  }
}

function startTag(
  s: string,
  from: number,
): { element: XmlElement; end: number; empty: boolean } {
  let at = from + 1;
  const name = (): string => {
    NAME.lastIndex = at;
    const m = NAME.exec(s);
    if (!m) throw new XmlError(`A name is expected at ${at}`);
    at = NAME.lastIndex;
    return m[0];
  };
  const space = (): boolean => {
    const start = at;
    SPACE.lastIndex = at;
    SPACE.exec(s);
    at = SPACE.lastIndex;
    return at > start;
  };
  const expect = (char: string): void => {
    if (s[at] !== char) throw new XmlError(`${char} is expected at ${at}`);
    at++;
  };
  const element: XmlElement = { name: name(), attrs: [], children: [] };
  const seen = new Set<string>();
  for (;;) {
    const spaced = space();
    if (s[at] === ">") return { element, end: at + 1, empty: false };
    if (s[at] === "/") {
      at++;
      expect(">");
      return { element, end: at, empty: true };
    }
    if (!spaced) throw new XmlError(`A space is expected at ${at}`);
    const attribute = name();
    space();
    expect("=");
    space();
    const quote = s[at];
    if (quote !== '"' && quote !== "'")
      throw new XmlError(`A quote is expected at ${at}`);
    const close = s.indexOf(quote, at + 1);
    if (close < 0) throw new XmlError("An attribute is not closed");
    const literal = s.slice(at + 1, close);
    if (literal.includes("<")) throw new XmlError("< in an attribute");
    if (seen.has(attribute)) throw new XmlError(`${attribute} twice`);
    seen.add(attribute);
    // XML reads a literal line end or tab in a value as a space.
    const value = unescape(lineEnds(literal).replace(/[\t\n]/g, " "));
    element.attrs.push({ name: attribute, value });
    at = close + 1;
  }
}

/** Refuses a DOCTYPE and anything not well formed. */
export function parseXml(text: string): XmlDocument {
  if (ILLEGAL.test(text)) throw new XmlError("An illegal character");
  const rootAt = skipMisc(text, text.startsWith("\uFEFF") ? 1 : 0);
  if (text[rootAt] !== "<") throw new XmlError("No root element");
  const first = startTag(text, rootAt);
  const root = first.element;
  const open: XmlElement[] = first.empty ? [] : [root];
  let at = first.end;
  let count = 1;
  for (let parent = open.at(-1); parent; parent = open.at(-1)) {
    const lt = text.indexOf("<", at);
    if (lt < 0) throw new XmlError(`<${parent.name}> is not closed`);
    if (lt > at) {
      const literal = text.slice(at, lt);
      if (literal.includes("]]>")) throw new XmlError("]]> in text");
      parent.children.push({ text: unescape(lineEnds(literal)) });
    }
    if (text[lt + 1] === "/") {
      NAME.lastIndex = lt + 2;
      const name = NAME.exec(text)?.[0];
      SPACE.lastIndex = lt + 2 + (name?.length ?? 0);
      SPACE.exec(text);
      if (name !== parent.name || text[SPACE.lastIndex] !== ">")
        throw new XmlError(`<${parent.name}> is closed wrongly`);
      at = SPACE.lastIndex + 1;
      open.pop();
      continue;
    }
    const end = rawEnd(text, lt);
    if (end >= 0) {
      const raw = text.slice(lt, end);
      if (/^<\?xml[\s?]/i.test(raw))
        throw new XmlError("A misplaced XML declaration");
      parent.children.push({ raw });
      at = end;
      continue;
    }
    const tag = startTag(text, lt);
    if (++count > MAX_ELEMENTS) throw new TooLargeError("Too many elements");
    parent.children.push(tag.element);
    if (!tag.empty) {
      if (open.length >= MAX_DEPTH) throw new XmlError("Nested too deeply");
      open.push(tag.element);
    }
    at = tag.end;
  }
  if (skipMisc(text, at) !== text.length)
    throw new XmlError("Content after the root element");
  return { before: text.slice(0, rootAt), root, after: text.slice(at) };
}

function escape(s: string, pattern: RegExp): string {
  // Writing it anyway would leave the user with a file Excel cannot open.
  if (ILLEGAL.test(s)) throw new XmlError("A character XML cannot hold");
  return s.replace(pattern, (c) => ESCAPES[c] ?? c);
}

function write(node: XmlNode, out: string[]): void {
  if ("text" in node) out.push(escape(node.text, /[&<>\r]/g));
  else if ("raw" in node) out.push(node.raw);
  else {
    out.push("<", node.name);
    for (const a of node.attrs)
      out.push(" ", a.name, '="', escape(a.value, /[&<>"\t\n\r]/g), '"');
    if (node.children.length === 0) out.push("/>");
    else {
      out.push(">");
      for (const c of node.children) write(c, out);
      out.push("</", node.name, ">");
    }
  }
}

export function serializeXml(doc: XmlDocument): string {
  const out = [doc.before];
  write(doc.root, out);
  out.push(doc.after);
  return out.join("");
}

export function isElement(n: XmlNode): n is XmlElement {
  return "name" in n;
}

/** "x:row" -> "row" */
export function localName(name: string): string {
  return name.slice(name.indexOf(":") + 1);
}

export function child(el: XmlElement, local: string): XmlElement | undefined {
  return el.children.find(
    (c): c is XmlElement => isElement(c) && localName(c.name) === local,
  );
}

export function childrenOf(el: XmlElement, local: string): XmlElement[] {
  return el.children.filter(
    (c): c is XmlElement => isElement(c) && localName(c.name) === local,
  );
}

/** In document order. */
export function descendants(el: XmlElement, local: string): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (parent: XmlElement): void => {
    for (const c of parent.children) {
      if (!isElement(c)) continue;
      if (localName(c.name) === local) found.push(c);
      walk(c);
    }
  };
  walk(el);
  return found;
}

/** By exact name first, else by local name (namespace declarations apart). */
export function attr(el: XmlElement, name: string): string | undefined {
  const found =
    el.attrs.find((a) => a.name === name) ??
    el.attrs.find(
      (a) => !a.name.startsWith("xmlns:") && localName(a.name) === name,
    );
  return found?.value;
}

/** By exact name, so that "id" never overwrites "r:id". null removes; the position is kept. */
export function setAttr(
  el: XmlElement,
  name: string,
  value: string | null,
): void {
  const at = el.attrs.findIndex((a) => a.name === name);
  if (value === null) {
    if (at >= 0) el.attrs.splice(at, 1);
  } else if (at >= 0) el.attrs[at] = { name, value };
  else el.attrs.push({ name, value });
}

/** All text and CDATA below. */
export function textOf(el: XmlElement): string {
  let text = "";
  for (const c of el.children) {
    if (isElement(c)) text += textOf(c);
    else if ("text" in c) text += c.text;
    else if (c.raw.startsWith("<![CDATA["))
      text += lineEnds(c.raw.slice(9, -3));
  }
  return text;
}

export function setText(el: XmlElement, text: string): void {
  el.children = [{ text }];
}

/** A new element with the same prefix as `like`. */
export function make(
  like: XmlElement,
  local: string,
  attrs: Record<string, string> = {},
  children: XmlNode[] = [],
): XmlElement {
  const prefix = like.name.slice(0, like.name.indexOf(":") + 1);
  return {
    name: prefix + local,
    attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    children,
  };
}
