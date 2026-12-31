/**
 * XML by offsets (excel LLD §4.2): elements remember where they stand in the text, and a change
 * is a splice of that text. Nothing is parsed and printed again.
 */
import { unreadable } from "./error";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Replaces the predefined entities and character references; no other entity exists without a DOCTYPE. */
export function unescape(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(\w+));/g,
    (all, hex: string | undefined, dec: string | undefined, name: string) => {
      if (hex === undefined && dec === undefined) return ENTITIES[name] ?? all;
      const code =
        hex !== undefined ? parseInt(hex, 16) : parseInt(dec as string, 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
}

/** Characters XML cannot hold in any form; half of a pair counts. Cells keep them with `encodeEscapes`. */
export const NOT_XML =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Text for an element's content or an attribute in double quotes. One such character would make the whole file unreadable, so it is left out. */
export function escape(s: string): string {
  return s
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;");
}

export interface Edit {
  start: number;
  end: number;
  text: string;
}

/** Applies edits given in any order; edits at the same place keep their order. They must not overlap. */
export function splice(text: string, edits: readonly Edit[]): string {
  if (edits.length === 0) return text;
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let at = 0;
  for (const e of sorted) {
    if (e.start < at || e.end < e.start)
      throw new Error(`overlapping edits at ${e.start}`);
    out += text.slice(at, e.start) + e.text;
    at = e.end;
  }
  return out + text.slice(at);
}

/** The element's text with edits inside it applied; their offsets are the ones of `src`. */
export function spliceEl(el: El, edits: readonly Edit[]): string {
  return splice(
    el.outer,
    edits.map((e) => ({
      start: e.start - el.start,
      end: e.end - el.start,
      text: e.text,
    })),
  );
}

const ATTR = /([^\s=/<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const localOf = (name: string): string => name.slice(name.indexOf(":") + 1);

/** An element and its offsets in `src`. */
export class El {
  readonly children: El[] = [];
  /** After the `>` of the opening tag. */
  readonly openEnd: number;
  /** Before the closing tag; equal to `openEnd` for an empty element. */
  closeStart: number;
  end: number;

  constructor(
    readonly src: string,
    /** The name with its prefix. */
    readonly qname: string,
    readonly start: number,
    openEnd: number,
  ) {
    this.openEnd = openEnd;
    this.closeStart = openEnd;
    this.end = openEnd;
  }

  get name(): string {
    return localOf(this.qname);
  }

  /** `x:` or nothing. */
  get prefix(): string {
    return this.qname.slice(0, this.qname.indexOf(":") + 1);
  }

  get selfClosing(): boolean {
    return this.src.charCodeAt(this.openEnd - 2) === 47;
  }

  get openTag(): string {
    return this.src.slice(this.start, this.openEnd);
  }

  get outer(): string {
    return this.src.slice(this.start, this.end);
  }

  get inner(): string {
    return this.src.slice(this.openEnd, this.closeStart);
  }

  /** Attributes by their written name, unescaped. */
  attrs(): Map<string, string> {
    const out = new Map<string, string>();
    const from = this.start + 1 + this.qname.length;
    for (const m of this.src.slice(from, this.openEnd).matchAll(ATTR))
      out.set(m[1] as string, unescape(m[2] ?? m[3] ?? ""));
    return out;
  }

  /** The attribute without a prefix. */
  attr(name: string): string | undefined {
    return readAttr(this.src, this.start + 1 + this.qname.length, name);
  }

  /** The attribute with this local name in a namespace, whatever its prefix (`r:id`). */
  nsAttr(name: string): string | undefined {
    for (const [key, value] of this.attrs())
      if (key.includes(":") && localOf(key) === name) return value;
    return undefined;
  }

  child(name: string): El | undefined {
    return this.children.find((c) => c.name === name);
  }

  all(name: string): El[] {
    return this.children.filter((c) => c.name === name);
  }

  /** Every element below this one, in document order. */
  *descendants(): Generator<El> {
    for (const c of this.children) {
      yield c;
      yield* c.descendants();
    }
  }

  /** The element's own text: comments dropped, CDATA as it is, line ends as XML reads them. */
  get text(): string {
    if (this.selfClosing) return "";
    let raw = "";
    let at = this.openEnd;
    const add = (piece: string): void => {
      raw += plainText(piece);
    };
    for (const c of this.children) {
      add(this.src.slice(at, c.start));
      at = c.end;
    }
    add(this.src.slice(at, this.closeStart));
    return raw;
  }
}

function plainText(piece: string): string {
  if (!piece.includes("<")) return unescape(piece.replace(/\r\n?/g, "\n"));
  let out = "";
  let at = 0;
  for (const m of piece.matchAll(
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>/g,
  )) {
    out += plainText(piece.slice(at, m.index)) + (m[1] ?? "");
    at = m.index + m[0].length;
  }
  return out + plainText(piece.slice(at));
}

const isSpace = (c: number): boolean =>
  c === 32 || c === 10 || c === 13 || c === 9;

/** The value of one attribute, reading from `at` (behind the tag's name) without a map of all of them. */
function readAttr(src: string, at: number, name: string): string | undefined {
  let i = at;
  for (;;) {
    while (isSpace(src.charCodeAt(i))) i++;
    const c = src.charCodeAt(i);
    if (c === 62 || c === 47 || Number.isNaN(c)) return undefined;
    const eq = src.indexOf("=", i);
    if (eq < 0) return undefined;
    let q = eq + 1;
    while (isSpace(src.charCodeAt(q))) q++;
    const close = src.indexOf(src[q] as string, q + 1);
    if (close < 0) return undefined;
    if (
      src.startsWith(name, i) &&
      (i + name.length === eq || src.slice(i, eq).trimEnd() === name)
    )
      return unescape(src.slice(q + 1, close));
    i = close + 1;
  }
}

/** Behind the `>` of the tag that starts at `lt`; `>` inside quotes does not count. */
function tagEnd(src: string, lt: number): number {
  let quote = 0;
  for (let i = lt + 1; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (quote !== 0) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 62) return i + 1;
    else if (c === 60) break;
  }
  throw unreadable("a tag without an end");
}

function after(src: string, mark: string, from: number): number {
  const i = src.indexOf(mark, from);
  if (i < 0) throw unreadable(`no ${mark}`);
  return i + mark.length;
}

/** The root element of a part. A `<!DOCTYPE` is refused: no entity is ever expanded. */
export function parseXml(src: string): El {
  const stack: El[] = [];
  let root: El | undefined;
  let i = 0;
  for (;;) {
    const lt = src.indexOf("<", i);
    if (lt < 0) break;
    const c = src.charCodeAt(lt + 1);
    if (c === 33) {
      if (src.startsWith("<!--", lt)) i = after(src, "-->", lt + 4);
      else if (src.startsWith("<![CDATA[", lt) && stack.length > 0)
        i = after(src, "]]>", lt + 9);
      else throw unreadable("a document type");
    } else if (c === 63) i = after(src, "?>", lt + 2);
    else if (c === 47) {
      const gt = src.indexOf(">", lt);
      const el = stack.pop();
      if (
        gt < 0 ||
        el === undefined ||
        src.slice(lt + 2, gt).trimEnd() !== el.qname
      )
        throw unreadable("an end tag that does not match");
      el.closeStart = lt;
      el.end = gt + 1;
      i = gt + 1;
    } else {
      const end = tagEnd(src, lt);
      let n = lt + 1;
      while (n < end) {
        const ch = src.charCodeAt(n);
        if (ch === 62 || ch === 47 || isSpace(ch)) break;
        n++;
      }
      if (n === lt + 1) throw unreadable("a tag without a name");
      const el = new El(src, src.slice(lt + 1, n), lt, end);
      const parent = stack[stack.length - 1];
      if (parent !== undefined) parent.children.push(el);
      else if (root === undefined) root = el;
      else throw unreadable("two root elements");
      if (!el.selfClosing) stack.push(el);
      i = end;
    }
  }
  if (root === undefined || stack.length > 0)
    throw unreadable("an element without an end");
  return root;
}

/** The edit that gives an element's opening tag an attribute, or takes it away. */
export function setAttr(el: El, name: string, value: string | undefined): Edit {
  const tag = el.openTag;
  const from = 1 + el.qname.length;
  for (const m of tag.slice(from).matchAll(ATTR)) {
    if (m[1] !== name) continue;
    const start = el.start + from + m.index;
    const end = start + m[0].length;
    if (value !== undefined)
      return { start, end, text: `${name}="${escape(value)}"` };
    // The space before the attribute goes with it.
    return {
      start: isSpace(el.src.charCodeAt(start - 1)) ? start - 1 : start,
      end,
      text: "",
    };
  }
  const at = el.start + from;
  return {
    start: at,
    end: at,
    text: value === undefined ? "" : ` ${name}="${escape(value)}"`,
  };
}

/** The edit that puts `xml` at the end of the element's content, opening an empty element. */
export function appendTo(el: El, xml: string): Edit {
  if (!el.selfClosing)
    return { start: el.closeStart, end: el.closeStart, text: xml };
  return {
    start: el.openEnd - 2,
    end: el.openEnd,
    text: `>${xml}</${el.qname}>`,
  };
}

/** The edit that replaces the element's whole content with text. */
export function setText(el: El, text: string): Edit {
  if (!el.selfClosing)
    return { start: el.openEnd, end: el.closeStart, text: escape(text) };
  return appendTo(el, escape(text));
}
