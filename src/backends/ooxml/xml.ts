// A lossless XML reader (excel LLD §4.2): what is not changed is written back as it was.
import { fileProblem } from "@/errors";

export interface XmlElement {
  /** Qualified name, prefix included. */
  name: string;
  /** The raw start tag; ends with `/>` when self-closing. */
  open: string;
  children: XmlNode[];
  /** The raw end tag; "" when self-closing. */
  close: string;
}
/** Text, comments, CDATA and processing instructions stay raw strings. */
export type XmlNode = XmlElement | string;

export interface XmlDocument {
  /** Declaration, comments and whitespace before the root. */
  head: string;
  root: XmlElement;
}

const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/[^<>]*>|<[^\s/>!?<][^\s/<>]*(?:\s+[^\s=/<>]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>|[^<]+|<!|</g;

const notReadable = () => fileProblem({ reason: "not-readable" });

/** Raw tokens; joined they give the input. A DOCTYPE or a broken tag is `not-readable`. */
export function scan(text: string): string[] {
  const tokens = text.match(TOKEN) ?? [];
  for (const t of tokens) if (t === "<" || t === "<!") throw notReadable();
  return tokens;
}

export function parseXml(text: string): XmlDocument {
  const top: XmlElement = { name: "", open: "", children: [], close: "" };
  const stack = [top];
  let parent = top;
  for (const t of scan(text)) {
    if (t[0] !== "<" || t[1] === "!" || t[1] === "?") {
      parent.children.push(t);
    } else if (t[1] === "/") {
      if (t.slice(2, -1).trimEnd() !== parent.name || stack.length === 1)
        throw notReadable();
      parent.close = t;
      stack.pop();
      parent = stack[stack.length - 1] as XmlElement;
    } else {
      let end = 1;
      while (end < t.length && !" \t\r\n/>".includes(t[end] as string)) end++;
      const node: XmlElement = {
        name: t.slice(1, end),
        open: t,
        children: [],
        close: "",
      };
      parent.children.push(node);
      if (t[t.length - 2] !== "/") {
        stack.push(node);
        parent = node;
      }
    }
  }
  const at = top.children.findIndex((c) => typeof c !== "string");
  const root = top.children[at];
  if (stack.length !== 1 || typeof root !== "object") throw notReadable();
  return { head: top.children.slice(0, at).join(""), root };
}

export function serialize(node: XmlNode): string {
  if (typeof node === "string") return node;
  if (node.close === "" && node.children.length === 0) return node.open;
  let inner = "";
  for (const c of node.children) inner += serialize(c);
  return node.close === ""
    ? `${node.open.replace(/\s*\/>$/, ">")}${inner}</${node.name}>`
    : `${node.open}${inner}${node.close}`;
}

export const serializeDocument = (doc: XmlDocument): string =>
  doc.head + serialize(doc.root);

export const clone = (e: XmlElement): XmlElement => ({
  name: e.name,
  open: e.open,
  close: e.close,
  children: e.children.map((c) => (typeof c === "string" ? c : clone(c))),
});

export const localName = (name: string): string =>
  name.slice(name.indexOf(":") + 1);
/** `x:` of `x:row`; "" without a prefix. New elements take their parent's. */
export const prefixOf = (name: string): string =>
  name.slice(0, name.indexOf(":") + 1);

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function unescape(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (all, e: string) => {
      if (e[0] !== "#") return ENTITIES[e] as string;
      const code = e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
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

const patterns = new Map<string, RegExp>();
function pattern(name: string): RegExp {
  let p = patterns.get(name);
  if (!p) {
    p = new RegExp(`(\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    patterns.set(name, p);
  }
  return p;
}

export function attr(e: XmlElement, name: string): string | undefined {
  const m = pattern(name).exec(e.open);
  return m ? unescape(m[2] ?? m[3] ?? "") : undefined;
}

/** `r:id`, whatever prefix the relationships namespace has. */
export const relId = (e: XmlElement): string | undefined =>
  attr(e, "[\\w.-]+:id");

/** Sets, adds or (with undefined) removes an attribute in place. */
export function setAttr(
  e: XmlElement,
  name: string,
  value: string | number | undefined,
): XmlElement {
  const p = pattern(name);
  const text =
    value === undefined ? "" : `${name}="${escapeAttr(String(value))}"`;
  if (p.test(e.open))
    e.open = e.open.replace(p, (_, space: string) =>
      text === "" ? "" : space + text,
    );
  else if (text !== "")
    e.open = e.open.replace(/\s*(\/?>)$/, (_, end: string) => ` ${text}${end}`);
  return e;
}

/** A new element; text children must already be escaped. */
export function element(
  name: string,
  attrs: Record<string, string | number | undefined> = {},
  children: XmlNode[] = [],
): XmlElement {
  let open = `<${name}`;
  for (const [k, v] of Object.entries(attrs))
    if (v !== undefined) open += ` ${k}="${escapeAttr(String(v))}"`;
  return children.length === 0
    ? { name, open: `${open}/>`, children, close: "" }
    : { name, open: `${open}>`, children, close: `</${name}>` };
}

export const elements = (e: XmlElement, local?: string): XmlElement[] =>
  e.children.filter(
    (c): c is XmlElement =>
      typeof c !== "string" &&
      (local === undefined || localName(c.name) === local),
  );

export const child = (e: XmlElement, local: string): XmlElement | undefined =>
  elements(e, local)[0];

/** The element and every descendant with this local name, in document order. */
export function descendants(e: XmlElement, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (n: XmlElement): void => {
    if (localName(n.name) === local) out.push(n);
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(e);
  return out;
}

export function textOf(e: XmlElement): string {
  let out = "";
  for (const c of e.children)
    if (typeof c !== "string") out += textOf(c);
    else if (c.startsWith("<![CDATA[")) out += c.slice(9, -3);
    else if (!c.startsWith("<")) out += unescape(c);
  return out;
}

export function setText(e: XmlElement, text: string): XmlElement {
  e.children = [escapeText(text)];
  if (e.close === "") {
    e.open = e.open.replace(/\s*\/>$/, ">");
    e.close = `</${e.name}>`;
  }
  return e;
}

/** Undoes `_xHHHH_`, the file format's way to hold what XML cannot. */
export const decodeX = (s: string): string =>
  s.includes("_x")
    ? s.replace(/_x([0-9a-fA-F]{4})_/g, (_, h: string) =>
        String.fromCharCode(parseInt(h, 16)),
      )
    : s;

const UNHOLDABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|\p{Surrogate}/gu;

export const encodeX = (s: string): string =>
  s
    .replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_")
    .replace(
      UNHOLDABLE,
      (c) =>
        `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    );
