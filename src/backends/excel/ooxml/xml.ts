/**
 * A lossless XML tree (excel LLD §2). Text, CDATA, comments, instructions and
 * attribute values are kept as written; only the spacing and quotes inside tags
 * and the form of an empty element are not. Nothing here recurses, so a deep
 * file cannot overflow the stack.
 */

export interface XmlElement {
  kind: "element";
  name: string;
  attrs: [name: string, raw: string][];
  children: XmlNode[];
}

/** `raw` is the source: entities, `<![CDATA[`, `<!--` and `<?` included. */
export type XmlNode =
  XmlElement | { kind: "text" | "cdata" | "other"; raw: string };

export interface XmlDocument {
  before: string;
  root: XmlElement;
  after: string;
}

export class XmlError extends Error {}

const START = /<([^\s/>"'=<&!?]+)/y;
const ATTRIBUTE = /\s+([^\s/>"'=<]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
const CLOSE = /\s*(\/?)>/y;
const END = /<\/([^\s/>]+)\s*>/y;

function matchAt(re: RegExp, text: string, at: number): RegExpExecArray {
  re.lastIndex = at;
  const match = re.exec(text);
  if (!match) throw new XmlError(`Malformed XML at position ${at}.`);
  return match;
}

/** The position after the next `close`. */
function skip(text: string, from: number, close: string): number {
  const found = text.indexOf(close, from);
  if (found < 0) throw new XmlError(`Missing ${close} after position ${from}.`);
  return found + close.length;
}

export function parseXml(text: string): XmlDocument {
  const open: XmlElement[] = [];
  let root: XmlElement | undefined;
  let rootStart = 0;
  let rootEnd = 0;
  let at = 0;

  const add = (kind: "text" | "cdata" | "other", end: number) => {
    const parent = open.at(-1);
    const raw = () => text.slice(at, end);
    if (parent) parent.children.push({ kind, raw: raw() });
    // Outside the root: kept as part of `before` or `after`.
    else if (kind === "cdata" || (kind === "text" && raw().trim() !== ""))
      throw new XmlError(`Text outside the root at position ${at}.`);
    at = end;
  };

  while (at < text.length) {
    if (text[at] !== "<") {
      const next = text.indexOf("<", at);
      add("text", next < 0 ? text.length : next);
    } else if (text.startsWith("<!--", at)) {
      add("other", skip(text, at + 4, "-->"));
    } else if (text.startsWith("<![CDATA[", at)) {
      add("cdata", skip(text, at + 9, "]]>"));
    } else if (text[at + 1] === "?") {
      add("other", skip(text, at + 2, "?>"));
    } else if (text[at + 1] === "!") {
      throw new XmlError("A document type is not allowed.");
    } else if (text[at + 1] === "/") {
      const [tag, name = ""] = matchAt(END, text, at);
      if (open.pop()?.name !== name)
        throw new XmlError(`Unexpected </${name}> at position ${at}.`);
      at += tag.length;
      if (open.length === 0) rootEnd = at;
    } else {
      const element: XmlElement = {
        kind: "element",
        name: matchAt(START, text, at)[1] ?? "",
        attrs: [],
        children: [],
      };
      const parent = open.at(-1);
      if (parent) parent.children.push(element);
      else if (root) throw new XmlError("More than one root element.");
      else {
        root = element;
        rootStart = at;
      }
      at = START.lastIndex;
      ATTRIBUTE.lastIndex = at;
      for (let m = ATTRIBUTE.exec(text); m; m = ATTRIBUTE.exec(text)) {
        element.attrs.push([m[1] ?? "", m[2] ?? m[3] ?? ""]);
        at = ATTRIBUTE.lastIndex;
      }
      const [tag, slash] = matchAt(CLOSE, text, at);
      at += tag.length;
      if (!slash) open.push(element);
      else if (!parent) rootEnd = at;
    }
  }
  if (!root) throw new XmlError("No root element.");
  const unclosed = open.at(-1);
  if (unclosed) throw new XmlError(`<${unclosed.name}> is not closed.`);
  return {
    before: text.slice(0, rootStart),
    root,
    after: text.slice(rootEnd),
  };
}

export function serializeXml(doc: XmlDocument): string {
  const out = [doc.before];
  // Nodes still to write; a string is an end tag.
  const todo: (XmlNode | string)[] = [doc.root];
  for (let node = todo.pop(); node !== undefined; node = todo.pop()) {
    if (typeof node === "string") out.push(node);
    else if (node.kind !== "element") out.push(node.raw);
    else {
      out.push("<", node.name);
      for (const [name, raw] of node.attrs) {
        const quote = raw.includes('"') ? "'" : '"';
        out.push(" ", name, "=", quote, raw, quote);
      }
      if (node.children.length === 0) out.push("/>");
      else {
        out.push(">");
        todo.push(`</${node.name}>`);
        for (const next of node.children.slice().reverse()) todo.push(next);
      }
    }
  }
  out.push(doc.after);
  return out.join("");
}

export function localName(el: XmlElement): string {
  return el.name.slice(el.name.indexOf(":") + 1);
}

/** Names compare without their prefix: `child(ws, "sheetData")` finds `x:sheetData`. */
export function child(el: XmlElement, local: string): XmlElement | undefined {
  return el.children.find(
    (n): n is XmlElement => n.kind === "element" && localName(n) === local,
  );
}

export function childrenOf(el: XmlElement, local?: string): XmlElement[] {
  return el.children.filter(
    (n): n is XmlElement =>
      n.kind === "element" && (local === undefined || localName(n) === local),
  );
}

/** In document order, `el` itself left out. */
export function descendants(el: XmlElement, local: string): XmlElement[] {
  const found: XmlElement[] = [];
  const todo = childrenOf(el).reverse();
  for (let next = todo.pop(); next; next = todo.pop()) {
    if (localName(next) === local) found.push(next);
    for (const node of childrenOf(next).reverse()) todo.push(node);
  }
  return found;
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decode(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g,
    (whole, hex?: string, dec?: string, name?: string) => {
      if (name) return NAMED[name] ?? whole;
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

/** XML reads a written CR LF or CR as LF; `&#13;` stays a CR. */
function lineEnds(raw: string): string {
  return raw.includes("\r") ? raw.replace(/\r\n?/g, "\n") : raw;
}

/** Decoded value. A name with a colon must match in full; one without never matches a prefixed attribute. */
export function attr(el: XmlElement, name: string): string | undefined {
  const found = el.attrs.find(([n]) => n === name);
  return found && decode(lineEnds(found[1]).replace(/[\t\n]/g, " "));
}

const FORBIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDFFF]/gu;

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};

function escape(value: string, special: RegExp): string {
  return value.replace(FORBIDDEN, "").replace(special, (c) => ESCAPES[c] ?? c);
}

export function setAttr(
  el: XmlElement,
  name: string,
  value: string | null,
): void {
  const at = el.attrs.findIndex(([n]) => n === name);
  if (value === null) {
    if (at >= 0) el.attrs.splice(at, 1);
    return;
  }
  const raw = escape(value, /[&<>"\t\n\r]/g);
  if (at >= 0) el.attrs[at] = [name, raw];
  else el.attrs.push([name, raw]);
}

/** Decoded, own text and CDATA. */
export function textOf(el: XmlElement): string {
  let out = "";
  for (const node of el.children) {
    if (node.kind === "text") out += decode(lineEnds(node.raw));
    else if (node.kind === "cdata") out += lineEnds(node.raw.slice(9, -3));
  }
  return out;
}

/** Adds xml:space="preserve" when it starts or ends with white space or holds a line break. */
export function setText(el: XmlElement, value: string): void {
  const raw = escape(value, /[&<>\r]/g);
  el.children = raw ? [{ kind: "text", raw }] : [];
  if (/^\s|\s$|[\r\n]/.test(value)) setAttr(el, "xml:space", "preserve");
}

/** A new element with the prefix of `like`. */
export function make(
  like: XmlElement,
  local: string,
  attrs: Record<string, string> = {},
  children: XmlNode[] = [],
): XmlElement {
  const prefix = like.name.slice(0, like.name.indexOf(":") + 1);
  const element: XmlElement = {
    kind: "element",
    name: prefix + local,
    attrs: [],
    children,
  };
  for (const [name, value] of Object.entries(attrs))
    setAttr(element, name, value);
  return element;
}
