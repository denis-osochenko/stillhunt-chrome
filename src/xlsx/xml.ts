/**
 * A lossless XML parser (excel LLD §4.2): prefixes, attribute order, quotes,
 * entities, comments and whitespace survive a round trip; an unchanged start
 * tag is written back from its source text.
 */
import { XlsxError } from "./errors";

export interface XmlAttr {
  name: string;
  /** The value as written, entities included. */
  raw: string;
  quote: string;
}

export interface XmlElement {
  type: "element";
  /** Qualified name as written. */
  name: string;
  local: string;
  ns: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  /** Prefix → namespace URI in force here; "" is the default namespace. */
  scope: ReadonlyMap<string, string>;
  /** Source of the start tag; dropped when an attribute changes. */
  start?: string;
  end?: string;
}

export type XmlNode =
  XmlElement | { type: "text"; raw: string } | { type: "other"; raw: string };

export interface XmlDocument {
  nodes: XmlNode[];
  root: XmlElement;
}

const MAX_DEPTH = 500;
const START =
  /<([^\s/>!?"'=<]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const ATTR = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const END = /<\/([^\s>]+)\s*>/y;

const corrupt = (why: string): never => {
  throw new XlsxError("corrupt", why);
};

const ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

export function decodeXml(raw: string): string {
  // XML reads a literal CR or CRLF as LF; a CR meant literally is written &#13;.
  const text = raw.includes("\r") ? raw.replace(/\r\n?/g, "\n") : raw;
  if (!text.includes("&")) return text;
  return text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (all, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? all;
    const code =
      name[1] === "x"
        ? parseInt(name.slice(2), 16)
        : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

export const encodeText = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;");

const encodeAttr = (s: string): string =>
  encodeText(s)
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;");

const prefixOf = (name: string): string => {
  const at = name.indexOf(":");
  return at < 0 ? "" : name.slice(0, at);
};

function element(
  name: string,
  attrs: XmlAttr[],
  outer: ReadonlyMap<string, string>,
): XmlElement {
  let scope = outer;
  for (const a of attrs) {
    if (a.name !== "xmlns" && !a.name.startsWith("xmlns:")) continue;
    if (scope === outer) scope = new Map(outer);
    (scope as Map<string, string>).set(a.name.slice(6), decodeXml(a.raw));
  }
  const prefix = prefixOf(name);
  return {
    type: "element",
    name,
    local: prefix === "" ? name : name.slice(prefix.length + 1),
    ns: scope.get(prefix) ?? "",
    attrs,
    children: [],
    scope,
  };
}

function attributes(source: string): XmlAttr[] {
  const out: XmlAttr[] = [];
  for (const m of source.matchAll(ATTR)) {
    const quote = m[2] === undefined ? "'" : '"';
    out.push({ name: m[1] as string, raw: m[2] ?? m[3] ?? "", quote });
  }
  return out;
}

/** The index after the construct opened at `at` and closed by `close`. */
function skip(text: string, at: number, close: string): number {
  const end = text.indexOf(close, at);
  if (end < 0) corrupt("unterminated markup");
  return end + close.length;
}

export function parseXml(text: string): XmlDocument {
  const nodes: XmlNode[] = [];
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  const empty: ReadonlyMap<string, string> = new Map();
  const add = (n: XmlNode): void => {
    (stack[stack.length - 1]?.children ?? nodes).push(n);
  };
  let at = 0;
  while (at < text.length) {
    const lt = text.indexOf("<", at);
    if (lt !== at) {
      const end = lt < 0 ? text.length : lt;
      add({ type: "text", raw: text.slice(at, end) });
      at = end;
      continue;
    }
    const c = text[at + 1];
    if (c === "!" || c === "?") {
      let end: number;
      if (text.startsWith("<!--", at)) end = skip(text, at + 4, "-->");
      else if (text.startsWith("<![CDATA[", at)) end = skip(text, at, "]]>");
      else if (c === "?") end = skip(text, at + 2, "?>");
      else return corrupt("DOCTYPE is not allowed");
      add({ type: "other", raw: text.slice(at, end) });
      at = end;
    } else if (c === "/") {
      END.lastIndex = at;
      const m = END.exec(text);
      const open = stack.pop();
      if (m === null || open === undefined || m[1] !== open.name)
        return corrupt("mismatched tag");
      open.end = m[0];
      at = END.lastIndex;
    } else {
      START.lastIndex = at;
      const m = START.exec(text);
      if (m === null) return corrupt("bad tag");
      const parent = stack[stack.length - 1];
      const el = element(
        m[1] as string,
        attributes(m[2] as string),
        parent?.scope ?? empty,
      );
      el.start = m[0];
      add(el);
      if (parent === undefined) {
        if (root !== undefined) return corrupt("two roots");
        root = el;
      }
      if (m[3] === "") {
        if (stack.length >= MAX_DEPTH) return corrupt("too deep");
        stack.push(el);
      }
      at = START.lastIndex;
    }
  }
  if (root === undefined || stack.length > 0) return corrupt("unclosed tag");
  return { nodes, root };
}

function write(node: XmlNode, out: string[]): void {
  if (node.type !== "element") {
    out.push(node.raw);
    return;
  }
  let start = node.start;
  const selfClosed = node.children.length === 0 && node.end === undefined;
  if (start !== undefined && start.endsWith("/>") !== selfClosed)
    start = undefined;
  if (start === undefined) {
    let tag = `<${node.name}`;
    for (const a of node.attrs)
      tag += ` ${a.name}=${a.quote}${a.raw}${a.quote}`;
    start = tag + (selfClosed ? "/>" : ">");
  }
  out.push(start);
  if (selfClosed) return;
  for (const c of node.children) write(c, out);
  out.push(node.end ?? `</${node.name}>`);
}

export function serializeXml(doc: XmlDocument): string {
  const out: string[] = [];
  for (const n of doc.nodes) write(n, out);
  return out.join("");
}

// ---- element helpers ----

export function elements(parent: XmlElement, local?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const n of parent.children)
    if (n.type === "element" && (local === undefined || n.local === local))
      out.push(n);
  return out;
}

export function child(
  parent: XmlElement | undefined,
  local: string,
): XmlElement | undefined {
  if (parent === undefined) return undefined;
  for (const n of parent.children)
    if (n.type === "element" && n.local === local) return n;
  return undefined;
}

/** Every element under `el`, in document order. */
export function* walk(el: XmlElement): Generator<XmlElement> {
  for (const n of el.children) {
    if (n.type !== "element") continue;
    yield n;
    yield* walk(n);
  }
}

export function attr(el: XmlElement, name: string): string | undefined {
  for (const a of el.attrs) if (a.name === name) return decodeXml(a.raw);
  return undefined;
}

/** An attribute named by namespace, whatever prefix the part gives it. */
export function attrNs(
  el: XmlElement,
  ns: string,
  local: string,
): string | undefined {
  for (const a of el.attrs) {
    const prefix = prefixOf(a.name);
    if (
      prefix !== "" &&
      a.name.slice(prefix.length + 1) === local &&
      el.scope.get(prefix) === ns
    )
      return decodeXml(a.raw);
  }
  return undefined;
}

export function setAttr(el: XmlElement, name: string, value: string): void {
  const found = el.attrs.find((a) => a.name === name);
  if (found === undefined)
    el.attrs.push({ name, raw: encodeAttr(value), quote: '"' });
  else {
    if (decodeXml(found.raw) === value) return;
    found.raw = encodeAttr(value);
    found.quote = '"';
  }
  delete el.start;
}

export function removeAttr(el: XmlElement, name: string): void {
  const at = el.attrs.findIndex((a) => a.name === name);
  if (at < 0) return;
  el.attrs.splice(at, 1);
  delete el.start;
}

export function textOf(el: XmlElement | undefined): string {
  if (el === undefined) return "";
  let out = "";
  for (const n of el.children) {
    if (n.type === "element") out += textOf(n);
    else if (n.type === "text") out += decodeXml(n.raw);
    else if (n.raw.startsWith("<![CDATA[")) out += n.raw.slice(9, -3);
  }
  return out;
}

export function setText(el: XmlElement, text: string): void {
  el.children =
    text === "" ? [] : [{ type: "text", raw: encodeText(text) } as const];
}

/**
 * A new element for `parent`: the main namespace of the parent unless `ns`
 * says otherwise, under the prefix the part uses for it.
 */
export function createElement(
  parent: XmlElement,
  local: string,
  attrs: Record<string, string | number> = {},
  children: XmlElement[] | string = [],
  ns: string = parent.ns,
): XmlElement {
  let prefix = prefixOf(parent.name);
  if (ns !== parent.ns) {
    prefix = "";
    for (const [p, uri] of parent.scope) if (uri === ns) prefix = p;
  }
  const el: XmlElement = {
    type: "element",
    name: prefix === "" ? local : `${prefix}:${local}`,
    local,
    ns,
    attrs: Object.entries(attrs).map(([name, v]) => ({
      name,
      raw: encodeAttr(String(v)),
      quote: '"',
    })),
    children: [],
    scope: parent.scope,
  };
  if (typeof children === "string") setText(el, children);
  else el.children = children;
  return el;
}

/** A deep copy whose changes leave the original alone. */
export function cloneElement(el: XmlElement): XmlElement {
  return {
    ...el,
    attrs: el.attrs.map((a) => ({ ...a })),
    children: el.children.map((n) =>
      n.type === "element" ? cloneElement(n) : { ...n },
    ),
  };
}

/** Puts `node` where the schema order has it: before the first sibling that comes later. */
export function insertInOrder(
  parent: XmlElement,
  node: XmlElement,
  order: readonly string[],
): void {
  const rank = order.indexOf(node.local);
  const at = parent.children.findIndex(
    (n) => n.type === "element" && order.indexOf(n.local) > rank,
  );
  if (at < 0) parent.children.push(node);
  else parent.children.splice(at, 0, node);
}

/** The child of that name, created in its schema place when missing. */
export function ensureChild(
  parent: XmlElement,
  local: string,
  order: readonly string[],
): XmlElement {
  const found = child(parent, local);
  if (found !== undefined) return found;
  const made = createElement(parent, local);
  insertInOrder(parent, made, order);
  return made;
}

export function removeChild(parent: XmlElement, node: XmlNode): void {
  const at = parent.children.indexOf(node);
  if (at >= 0) parent.children.splice(at, 1);
}
