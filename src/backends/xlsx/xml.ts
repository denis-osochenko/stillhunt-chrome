/**
 * A small XML tree that round-trips byte for byte. Every element keeps the
 * source text it was parsed from (`raw`) until something inside it changes;
 * changing a node clears `raw` on it and on every ancestor (`touch`), so an
 * element nobody touched serialises exactly as it was read. DOMParser is not
 * available in the extension's service worker, so this is the only parser.
 */

export interface XmlAttr {
  name: string;
  /** The attribute value as written in the file (entities kept). */
  value: string;
  quote: '"' | "'";
}

export interface XmlElement {
  kind: "el";
  name: string;
  attrs: XmlAttr[];
  children: XmlNode[];
  selfClosing: boolean;
  /** Source text of this element, kept while nothing inside it changed. */
  raw?: string;
  parent?: XmlElement;
}

/** Text, CDATA, comment, processing instruction, doctype or the XML declaration. */
export interface XmlLeaf {
  kind: "raw";
  raw: string;
  /** Decoded character data of a text or CDATA node. */
  text?: string;
}

export type XmlNode = XmlElement | XmlLeaf;

export interface XmlDoc {
  /** Everything before the root element (declaration, comments, whitespace). */
  prolog: XmlNode[];
  root: XmlElement;
  /** Everything after the root element. */
  epilog: XmlNode[];
}

import { escapeAttr, escapeText, unescapeXml } from "./xml-parse";
export {
  escapeAttr,
  escapeText,
  parseXml,
  serializeXml,
  unescapeXml,
} from "./xml-parse";

/** Drops the cached source of `el` and of every ancestor: they must be written from their parts. */
export function touch(el: XmlElement): void {
  let cur: XmlElement | undefined = el;
  while (cur !== undefined) {
    delete cur.raw;
    cur = cur.parent;
  }
}

/** Children of `el` that are elements, optionally by local name (the part after a prefix). */
export function elementChildren(el: XmlElement, local?: string): XmlElement[] {
  const out: XmlElement[] = [];
  for (const c of el.children) {
    if (c.kind === "el" && (local === undefined || localName(c.name) === local))
      out.push(c);
  }
  return out;
}

export function childElement(
  el: XmlElement,
  local: string,
): XmlElement | undefined {
  return elementChildren(el, local)[0];
}

export function localName(name: string): string {
  const i = name.indexOf(":");
  return i === -1 ? name : name.slice(i + 1);
}

/** Decoded value of an attribute, or undefined when absent. Compares by exact name. */
export function attr(el: XmlElement, name: string): string | undefined {
  const a = el.attrs.find((x) => x.name === name);
  return a === undefined ? undefined : unescapeXml(a.value);
}

/** Sets an attribute to a decoded value (escaped on write); appends it when absent. */
export function setAttr(el: XmlElement, name: string, value: string): void {
  const escaped = escapeAttr(value);
  const existing = el.attrs.find((x) => x.name === name);
  if (existing !== undefined) {
    if (existing.value === escaped) return;
    existing.value = escaped;
  } else {
    el.attrs.push({ name, value: escaped, quote: '"' });
  }
  touch(el);
}

export function removeAttr(el: XmlElement, name: string): void {
  const i = el.attrs.findIndex((x) => x.name === name);
  if (i === -1) return;
  el.attrs.splice(i, 1);
  touch(el);
}

/** Decoded text of all character data below `el`. */
export function textOf(el: XmlElement): string {
  let out = "";
  for (const c of el.children) {
    if (c.kind === "el") out += textOf(c);
    else if (c.text !== undefined) out += c.text;
  }
  return out;
}

/** A new element; `attrs` are decoded values. */
export function newElement(
  name: string,
  attrs: Record<string, string> = {},
  children: XmlNode[] = [],
): XmlElement {
  const el: XmlElement = {
    kind: "el",
    name,
    attrs: Object.entries(attrs).map(([n, v]) => ({
      name: n,
      value: escapeAttr(v),
      quote: '"' as const,
    })),
    children: [],
    selfClosing: children.length === 0,
  };
  for (const c of children) appendChild(el, c);
  return el;
}

/** A text node with the decoded character data `s`. */
export function newText(s: string): XmlLeaf {
  return { kind: "raw", raw: escapeText(s), text: s };
}

export function appendChild(parent: XmlElement, child: XmlNode): void {
  if (child.kind === "el") child.parent = parent;
  parent.children.push(child);
  parent.selfClosing = false;
  touch(parent);
}

/** Inserts `child` before `before` (or at the end when `before` is undefined). */
export function insertBefore(
  parent: XmlElement,
  child: XmlNode,
  before: XmlNode | undefined,
): void {
  if (before === undefined) {
    appendChild(parent, child);
    return;
  }
  if (child.kind === "el") child.parent = parent;
  parent.children.splice(parent.children.indexOf(before), 0, child);
  parent.selfClosing = false;
  touch(parent);
}

export function removeChild(parent: XmlElement, child: XmlNode): void {
  const i = parent.children.indexOf(child);
  if (i === -1) return;
  parent.children.splice(i, 1);
  touch(parent);
}

/** Replaces the children of `el` with `children` (new or existing nodes). */
export function setChildren(el: XmlElement, children: XmlNode[]): void {
  el.children = [];
  el.selfClosing = false;
  for (const c of children) {
    if (c.kind === "el") c.parent = el;
    el.children.push(c);
  }
  el.selfClosing = children.length === 0;
  touch(el);
}

/** The `XmlDoc` of a new document holding `root`, with the standard XML declaration. */
export function newDoc(root: XmlElement): XmlDoc {
  return {
    prolog: [
      {
        kind: "raw",
        raw: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
      },
    ],
    root,
    epilog: [],
  };
}

/** A structural key of an element: names, decoded attributes and children; source text and whitespace-only text are ignored. */
export function signature(el: XmlElement): string {
  const attrs = [...el.attrs]
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
    .map((x) => `${x.name}=${unescapeXml(x.value)}`)
    .join(" ");
  const body = el.children
    .map((n) => {
      if (n.kind === "el") return signature(n);
      if (n.text !== undefined)
        return n.text.trim() === "" ? "" : `"${n.text}"`;
      return `~${n.raw}`;
    })
    .join("");
  return `<${el.name} ${attrs}>${body}</${el.name}>`;
}

/** A deep copy of `el` without its source text. */
export function cloneElement(el: XmlElement): XmlElement {
  const copy: XmlElement = {
    kind: "el",
    name: el.name,
    attrs: el.attrs.map((a) => ({ ...a })),
    children: [],
    selfClosing: el.children.length === 0,
  };
  for (const c of el.children) {
    if (c.kind === "el") appendChild(copy, cloneElement(c));
    else copy.children.push(c);
  }
  return copy;
}

/**
 * Inserts `el` into `parent` at its place in `order` (a schema's child sequence): before the first child
 * whose name comes later in `order`, so after every child of the same or an earlier name.
 */
export function insertOrdered(
  parent: XmlElement,
  el: XmlElement,
  order: readonly string[],
): void {
  const rank = order.indexOf(el.name.replace(/^.*:/, ""));
  let before: XmlNode | undefined;
  for (const c of parent.children) {
    if (c.kind !== "el") continue;
    const r = order.indexOf(localName(c.name));
    if (r > rank) {
      before = c;
      break;
    }
  }
  insertBefore(parent, el, before);
}
