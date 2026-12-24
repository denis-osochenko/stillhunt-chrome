/**
 * A minimal XML parser and serializer for the OOXML parts the extension rewrites
 * (HLD §6). It keeps every node it does not understand: elements, attributes,
 * text (with its original escaping), comments, CDATA, processing instructions
 * and the XML declaration all survive a parse-serialize round trip unchanged,
 * so user content such as conditional formatting, data validation, merges,
 * comments and drawings is never dropped by a save.
 */

export interface XmlAttr {
  name: string;
  quote: '"' | "'";
  /** The raw value between the quotes, as written in the source. */
  value: string;
}

export interface XmlElement {
  kind: "element";
  name: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  selfClosing: boolean;
}

export interface XmlText {
  kind: "text";
  /** The raw text, including any character references as written. */
  raw: string;
}

export interface XmlRaw {
  kind: "comment" | "cdata" | "pi" | "doctype";
  raw: string;
}

export type XmlNode = XmlElement | XmlText | XmlRaw;

/** Thrown on malformed input; the backend layer maps it to a TrackerError. */
export class XmlError extends Error {}

const ELEMENT_NAME = /^[^\s<>/=?]+/;

function parseAttrs(
  source: string,
  at: number,
): { attrs: XmlAttr[]; end: number } {
  const attrs: XmlAttr[] = [];
  let i = at;
  for (;;) {
    while (i < source.length && /\s/.test(source.charAt(i))) i++;
    if (i >= source.length || source[i] === ">" || source.startsWith("/>", i))
      return { attrs, end: i };
    const m = ELEMENT_NAME.exec(source.slice(i));
    if (!m) throw new XmlError("Malformed attribute name");
    const name = m[0];
    i += name.length;
    while (i < source.length && /\s/.test(source.charAt(i))) i++;
    if (source[i] !== "=")
      throw new XmlError(`Attribute "${name}" has no value`);
    i++;
    while (i < source.length && /\s/.test(source.charAt(i))) i++;
    const quote = source[i];
    if (quote !== '"' && quote !== "'")
      throw new XmlError(`Attribute "${name}" has an unquoted value`);
    const close = source.indexOf(quote, i + 1);
    if (close === -1) throw new XmlError(`Attribute "${name}" is not closed`);
    attrs.push({ name, quote, value: source.slice(i + 1, close) });
    i = close + 1;
  }
}

/** Parse a document into its top-level nodes (declaration, root, trailing junk). */
export function parseXml(source: string): XmlNode[] {
  const nodes: XmlNode[] = [];
  const stack: XmlElement[] = [];
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const top = () => {
    const last = stack[stack.length - 1];
    return last === undefined ? nodes : last.children;
  };
  let textStart = i;
  const flushText = (end: number) => {
    if (end > textStart) {
      top().push({ kind: "text", raw: source.slice(textStart, end) });
      textStart = end;
    }
  };
  while (i < source.length) {
    const lt = source.indexOf("<", i);
    if (lt === -1) break;
    flushText(lt);
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt);
      if (end === -1) throw new XmlError("Unclosed comment");
      top().push({ kind: "comment", raw: source.slice(lt, end + 3) });
      i = textStart = end + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt);
      if (end === -1) throw new XmlError("Unclosed CDATA section");
      top().push({ kind: "cdata", raw: source.slice(lt, end + 3) });
      i = textStart = end + 3;
      continue;
    }
    if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt);
      if (end === -1) throw new XmlError("Unclosed processing instruction");
      top().push({ kind: "pi", raw: source.slice(lt, end + 2) });
      i = textStart = end + 2;
      continue;
    }
    if (source.startsWith("<!", lt)) {
      // A DOCTYPE or other declaration: copy to the matching close bracket.
      let depth = 0;
      let end = lt;
      for (; end < source.length; end++) {
        if (source[end] === "[") depth++;
        else if (source[end] === "]") depth--;
        else if (source[end] === ">" && depth === 0) break;
      }
      top().push({ kind: "doctype", raw: source.slice(lt, end + 1) });
      i = textStart = end + 1;
      continue;
    }
    if (source.startsWith("</", lt)) {
      const end = source.indexOf(">", lt);
      if (end === -1) throw new XmlError("Unclosed end tag");
      const name = source.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name)
        throw new XmlError(`Unexpected end tag </${name}>`);
      i = textStart = end + 1;
      continue;
    }
    // A start tag, possibly self-closing.
    const nameMatch = ELEMENT_NAME.exec(source.slice(lt + 1));
    if (!nameMatch) throw new XmlError("Malformed start tag");
    const name = nameMatch[0];
    const { attrs, end } = parseAttrs(source, lt + 1 + name.length);
    const selfClosing = source.startsWith("/>", end);
    const element: XmlElement = {
      kind: "element",
      name,
      attrs,
      children: [],
      selfClosing,
    };
    top().push(element);
    if (!selfClosing) stack.push(element);
    i = textStart = selfClosing ? end + 2 : end + 1;
  }
  flushText(source.length);
  if (stack.length > 0) throw new XmlError("Unclosed element");
  return nodes;
}

/**
 * Drops the code points XML 1.0 forbids — most C0 and C1 controls, the two
 * non-characters and lone surrogates — keeping tab, newline and carriage
 * return (ECMA-376 §22.2). Cell text carrying them would corrupt the part.
 */
function stripIllegal(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp <= 8 ||
      (cp >= 11 && cp <= 12) ||
      (cp >= 14 && cp <= 31) ||
      cp === 0xfeff ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      cp === 0xfffe ||
      cp === 0xffff
    )
      continue;
    out += ch;
  }
  return out;
}

export function escapeText(raw: string): string {
  return stripIllegal(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function escapeAttr(raw: string): string {
  return escapeText(raw).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function serializeNode(node: XmlNode): string {
  switch (node.kind) {
    case "text":
    case "comment":
    case "cdata":
    case "pi":
    case "doctype":
      return node.raw;
    case "element": {
      const attrs = node.attrs
        .map((a) => ` ${a.name}=${a.quote}${a.value}${a.quote}`)
        .join("");
      if (node.selfClosing && node.children.length === 0)
        return `<${node.name}${attrs}/>`;
      return (
        `<${node.name}${attrs}>` +
        node.children.map(serializeNode).join("") +
        `</${node.name}>`
      );
    }
  }
}

/** Serialize top-level nodes back to a string. */
export function serializeXml(nodes: XmlNode[]): string {
  return nodes.map(serializeNode).join("");
}

/** The root element of a parsed document, or null when there is none. */
export function rootOf(nodes: XmlNode[]): XmlElement | null {
  return nodes.find((n): n is XmlElement => n.kind === "element") ?? null;
}

/** First element with the given name among `children`' descendants (depth first). */
export function find(el: XmlElement, name: string): XmlElement | null {
  for (const child of el.children) {
    if (child.kind !== "element") continue;
    if (child.name === name) return child;
    const deep = find(child, name);
    if (deep) return deep;
  }
  return null;
}

/** Every element with the given name below `el` (not including `el`), depth first. */
export function findAll(el: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (node: XmlElement) => {
    for (const child of node.children) {
      if (child.kind !== "element") continue;
      if (child.name === name) out.push(child);
      walk(child);
    }
  };
  walk(el);
  return out;
}

/** Direct child elements with the given name, in order. */
export function childrenNamed(el: XmlElement, name: string): XmlElement[] {
  return el.children.filter(
    (c): c is XmlElement => c.kind === "element" && c.name === name,
  );
}

/** The raw value of an attribute, or undefined. */
export function attr(el: XmlElement, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

/** Set an attribute value (escaped on output), keeping its position. */
export function setAttr(el: XmlElement, name: string, value: string): void {
  const existing = el.attrs.find((a) => a.name === name);
  if (existing) {
    existing.value = escapeAttr(value);
    return;
  }
  el.attrs.push({ name, quote: '"', value: escapeAttr(value) });
}

export function removeAttr(el: XmlElement, name: string): void {
  el.attrs = el.attrs.filter((a) => a.name !== name);
}

/** A new empty element. */
export function element(name: string): XmlElement {
  return { kind: "element", name, attrs: [], children: [], selfClosing: false };
}

/** Replace an element's children with one escaped text node. */
export function setText(el: XmlElement, text: string): void {
  el.children = [{ kind: "text", raw: escapeText(text) }];
  el.selfClosing = false;
}

/** The raw text of an element's direct text children, concatenated. */
export function rawText(el: XmlElement): string {
  return el.children
    .filter((c): c is XmlText => c.kind === "text")
    .map((c) => c.raw)
    .join("");
}

/**
 * The text of an element with character references resolved: enough for cell
 * values, where the only references Excel writes are the standard five plus
 * numeric ones.
 */
export function textOf(el: XmlElement): string {
  return collect(el);
  function collect(node: XmlElement): string {
    let out = "";
    for (const child of node.children) {
      if (child.kind === "text") out += decode(child.raw);
      else if (child.kind === "cdata") out += child.raw.slice(9, -3);
      else if (child.kind === "element") out += collect(child);
    }
    return out;
  }
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Resolve the character references Excel writes in text and attribute values. */
export function decodeRefs(raw: string): string {
  return decode(raw);
}

function decode(raw: string): string {
  return raw.replace(
    /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g,
    (all, body: string) => {
      if (body.startsWith("#x") || body.startsWith("#X"))
        return String.fromCodePoint(parseInt(body.slice(2), 16));
      if (body.startsWith("#"))
        return String.fromCodePoint(Number(body.slice(1)));
      return NAMED[body] ?? all;
    },
  );
}
