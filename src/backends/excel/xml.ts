/**
 * A small, faithful XML tree for OOXML parts (the worker has no DOMParser).
 * Attribute values and text keep their source escaping, so parts of a document
 * that are not touched serialize back as they were.
 */

export interface XElement {
  name: string;
  /** [name, raw (escaped) value] in source order. */
  attrs: [string, string][];
  /** Elements, or raw markup: escaped text, CDATA, comments, processing instructions. */
  children: XNode[];
}
export type XNode = XElement | string;

export interface XDocument {
  /** Everything before the root element (declaration, comments). */
  prolog: string;
  root: XElement;
}

export class XmlError extends Error {}

export const isElement = (n: XNode): n is XElement => typeof n !== "string";

const OPEN =
  /<([^\s/>!?][^\s/>]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function parseXml(source: string): XDocument {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  let prolog = "";
  let root: XElement | undefined;
  const stack: XElement[] = [];
  let at = 0;
  const raw = (markup: string) => {
    const top = stack[stack.length - 1];
    if (top) top.children.push(markup);
    else if (!root) prolog += markup;
  };
  const skipTo = (end: string) => {
    const i = text.indexOf(end, at);
    if (i < 0) throw new XmlError("Unclosed markup");
    raw(text.slice(at, i + end.length));
    at = i + end.length;
  };
  while (at < text.length) {
    if (text[at] !== "<") {
      let i = text.indexOf("<", at);
      if (i < 0) i = text.length;
      const chunk = text.slice(at, i);
      if (stack.length === 0 && chunk.trim() !== "")
        throw new XmlError("Text outside the root element");
      raw(chunk);
      at = i;
    } else if (text.startsWith("<!--", at)) skipTo("-->");
    else if (text.startsWith("<![CDATA[", at)) skipTo("]]>");
    else if (text.startsWith("<?", at)) skipTo("?>");
    else if (text.startsWith("</", at)) {
      const i = text.indexOf(">", at);
      const open = stack.pop();
      if (i < 0 || !open || text.slice(at + 2, i).trim() !== open.name)
        throw new XmlError("Mismatched end tag");
      at = i + 1;
    } else {
      OPEN.lastIndex = at;
      const m = OPEN.exec(text);
      if (!m) throw new XmlError("Malformed tag");
      const el: XElement = { name: m[1] as string, attrs: [], children: [] };
      if (m[2]) {
        ATTR.lastIndex = 0;
        let a: RegExpExecArray | null;
        while ((a = ATTR.exec(m[2])) !== null)
          el.attrs.push([
            a[1] as string,
            a[2] ?? (a[3] ?? "").replace(/"/g, "&quot;"),
          ]);
      }
      const top = stack[stack.length - 1];
      if (top) top.children.push(el);
      else if (root) throw new XmlError("Two root elements");
      else root = el;
      if (m[3] !== "/") stack.push(el);
      at = OPEN.lastIndex;
    }
  }
  if (!root || stack.length > 0) throw new XmlError("Unclosed element");
  return { prolog, root };
}

function write(el: XElement, out: string[]): void {
  out.push("<", el.name);
  for (const [k, v] of el.attrs) out.push(" ", k, '="', v, '"');
  if (el.children.length === 0) {
    out.push("/>");
    return;
  }
  out.push(">");
  for (const c of el.children)
    if (typeof c === "string") out.push(c);
    else write(c, out);
  out.push("</", el.name, ">");
}

export function serializeXml(doc: XDocument): string {
  const out = [doc.prolog];
  write(doc.root, out);
  return out.join("");
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (whole, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? whole;
    const code =
      e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

export const escapeText = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;");

export const escapeAttr = (s: string): string =>
  escapeText(s)
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;");

/** The name without its namespace prefix. */
export function local(name: string): string {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
}
export function prefixOf(name: string): string {
  const i = name.indexOf(":");
  return i < 0 ? "" : name.slice(0, i + 1);
}

export function getAttr(el: XElement, name: string): string | undefined {
  for (const [k, v] of el.attrs) if (k === name) return decodeEntities(v);
  return undefined;
}

/** A relationship-namespace attribute (`r:id`), whatever its prefix. */
export function getRelId(el: XElement, name = "id"): string | undefined {
  for (const [k, v] of el.attrs)
    if (k.includes(":") && local(k) === name) return decodeEntities(v);
  return undefined;
}

export function setAttr(el: XElement, name: string, value: string): void {
  const found = el.attrs.find(([k]) => k === name);
  if (found) found[1] = escapeAttr(value);
  else el.attrs.push([name, escapeAttr(value)]);
}

export function removeAttr(el: XElement, name: string): void {
  el.attrs = el.attrs.filter(([k]) => k !== name);
}

export function elements(el: XElement): XElement[] {
  return el.children.filter(isElement);
}

export function child(el: XElement, name: string): XElement | undefined {
  for (const c of el.children)
    if (typeof c !== "string" && local(c.name) === name) return c;
  return undefined;
}

export function children(el: XElement, name: string): XElement[] {
  return elements(el).filter((c) => local(c.name) === name);
}

/** Every descendant (and `el` itself) with the local name. */
export function descendants(
  el: XElement,
  name: string,
  out: XElement[] = [],
): XElement[] {
  if (local(el.name) === name) out.push(el);
  for (const c of el.children)
    if (typeof c !== "string") descendants(c, name, out);
  return out;
}

export function removeChild(el: XElement, c: XElement): void {
  const i = el.children.indexOf(c);
  if (i >= 0) el.children.splice(i, 1);
}

export function textContent(el: XElement): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c !== "string") out += textContent(c);
    else if (c.startsWith("<![CDATA[")) out += c.slice(9, -3);
    else if (!c.startsWith("<"))
      out += decodeEntities(c.replace(/\r\n?/g, "\n"));
  }
  return out;
}

export function setText(el: XElement, value: string): void {
  el.children = value === "" ? [] : [escapeText(value)];
}

export function element(
  name: string,
  attrs: Record<string, string | number> = {},
  kids: XNode[] = [],
): XElement {
  return {
    name,
    attrs: Object.entries(attrs).map(([k, v]) => [k, escapeAttr(String(v))]),
    children: kids,
  };
}

/** An element holding only text. */
export function textElement(
  name: string,
  value: string,
  attrs: Record<string, string | number> = {},
): XElement {
  return element(name, attrs, value === "" ? [] : [escapeText(value)]);
}
