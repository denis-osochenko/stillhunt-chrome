/**
 * Parsing and serialising of the XML tree (see xml.ts). The parser keeps the
 * source text of every element; the serialiser writes that text back for
 * elements nobody changed.
 */
import type { XmlDoc, XmlElement, XmlLeaf, XmlNode } from "./xml";

const NAME = /[^\s/>="']+/y;
const WS = /\s*/y;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function unescapeXml(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (m, body: string) => {
      if (body.startsWith("#x"))
        return String.fromCodePoint(parseInt(body.slice(2), 16));
      if (body.startsWith("#"))
        return String.fromCodePoint(Number(body.slice(1)));
      return ENTITIES[body] ?? m;
    },
  );
}

/** Escapes character data for element text. */
export function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Escapes an attribute value written with double quotes. */
export function escapeAttr(s: string): string {
  return escapeText(s)
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;");
}

class Parser {
  private i = 0;

  constructor(private readonly s: string) {}

  fail(what: string): never {
    throw new Error(`malformed XML: ${what} at ${this.i}`);
  }

  document(): XmlDoc {
    const prolog: XmlNode[] = [];
    this.misc(prolog);
    if (this.s[this.i] !== "<") this.fail("no root element");
    const root = this.element(undefined);
    const epilog: XmlNode[] = [];
    this.misc(epilog);
    if (this.i < this.s.length) this.fail("content after the root element");
    if (
      epilog.some(
        (n) => n.kind === "raw" && n.text !== undefined && n.text.trim() !== "",
      )
    ) {
      this.fail("content after the root element");
    }
    return { prolog, root, epilog };
  }

  /** Comments, processing instructions, doctype and whitespace before or after the root. */
  private misc(out: XmlNode[]): void {
    while (this.i < this.s.length) {
      if (
        this.s[this.i] === "<" &&
        this.s[this.i + 1] !== "?" &&
        this.s.startsWith("<!--", this.i)
      ) {
        out.push(this.leaf("-->"));
      } else if (this.s.startsWith("<?", this.i)) {
        out.push(this.leaf("?>"));
      } else if (this.s.startsWith("<!DOCTYPE", this.i)) {
        out.push(this.doctype());
      } else if (this.s[this.i] === "<") {
        return;
      } else {
        const start = this.i;
        const end = this.s.indexOf("<", start);
        this.i = end === -1 ? this.s.length : end;
        const raw = this.s.slice(start, this.i);
        out.push({ kind: "raw", raw, text: unescapeXml(raw) });
      }
    }
  }

  /** A leaf that ends at the first `close` after the current position (inclusive). */
  private leaf(close: string): XmlLeaf {
    const start = this.i;
    const end = this.s.indexOf(close, start + 2);
    if (end === -1) this.fail(`unterminated ${close}`);
    this.i = end + close.length;
    return { kind: "raw", raw: this.s.slice(start, this.i) };
  }

  private doctype(): XmlLeaf {
    const start = this.i;
    let depth = 0;
    for (; this.i < this.s.length; this.i++) {
      const ch = this.s[this.i];
      if (ch === "[") depth++;
      else if (ch === "]") depth--;
      else if (ch === ">" && depth === 0) {
        this.i++;
        return { kind: "raw", raw: this.s.slice(start, this.i) };
      }
    }
    return this.fail("unterminated doctype");
  }

  private name(): string {
    NAME.lastIndex = this.i;
    const m = NAME.exec(this.s);
    if (m === null) this.fail("expected a name");
    this.i = NAME.lastIndex;
    return m[0];
  }

  private skipWs(): void {
    WS.lastIndex = this.i;
    WS.exec(this.s);
    this.i = WS.lastIndex;
  }

  private element(parent: XmlElement | undefined): XmlElement {
    const start = this.i;
    this.i++; // <
    const el: XmlElement = {
      kind: "el",
      name: this.name(),
      attrs: [],
      children: [],
      selfClosing: false,
    };
    if (parent) el.parent = parent;
    for (;;) {
      this.skipWs();
      const ch = this.s[this.i];
      if (ch === "/" && this.s[this.i + 1] === ">") {
        this.i += 2;
        el.selfClosing = true;
        break;
      }
      if (ch === ">") {
        this.i++;
        break;
      }
      const attrName = this.name();
      this.skipWs();
      if (this.s[this.i] !== "=") this.fail("expected =");
      this.i++;
      this.skipWs();
      const quote = this.s[this.i];
      if (quote !== '"' && quote !== "'") this.fail("expected a quote");
      const close = this.s.indexOf(quote, this.i + 1);
      if (close === -1) this.fail("unterminated attribute");
      el.attrs.push({
        name: attrName,
        value: this.s.slice(this.i + 1, close),
        quote,
      });
      this.i = close + 1;
    }
    if (!el.selfClosing) this.content(el);
    el.raw = this.s.slice(start, this.i);
    return el;
  }

  private content(el: XmlElement): void {
    for (;;) {
      if (this.i >= this.s.length) this.fail(`unclosed ${el.name}`);
      if (this.s.startsWith("</", this.i)) {
        this.i += 2;
        const end = this.name();
        if (end !== el.name) this.fail(`</${end}> closes ${el.name}`);
        this.skipWs();
        if (this.s[this.i] !== ">") this.fail("expected >");
        this.i++;
        return;
      }
      if (this.s.startsWith("<![CDATA[", this.i)) {
        const start = this.i;
        const close = this.s.indexOf("]]>", start);
        if (close === -1) this.fail("unterminated CDATA");
        this.i = close + 3;
        el.children.push({
          kind: "raw",
          raw: this.s.slice(start, this.i),
          text: this.s.slice(start + 9, close),
        });
      } else if (this.s.startsWith("<!--", this.i)) {
        el.children.push(this.leaf("-->"));
      } else if (this.s.startsWith("<?", this.i)) {
        el.children.push(this.leaf("?>"));
      } else if (this.s[this.i] === "<") {
        el.children.push(this.element(el));
      } else {
        const start = this.i;
        const end = this.s.indexOf("<", start);
        this.i = end === -1 ? this.s.length : end;
        const raw = this.s.slice(start, this.i);
        el.children.push({ kind: "raw", raw, text: unescapeXml(raw) });
      }
    }
  }
}

export function parseXml(source: string): XmlDoc {
  return new Parser(source).document();
}

function serializeElement(el: XmlElement): string {
  if (el.raw !== undefined) return el.raw;
  const attrs = el.attrs
    .map((a) => ` ${a.name}=${a.quote}${a.value}${a.quote}`)
    .join("");
  if (el.children.length === 0 && el.selfClosing)
    return `<${el.name}${attrs}/>`;
  const body = el.children
    .map((c) => (c.kind === "el" ? serializeElement(c) : c.raw))
    .join("");
  return `<${el.name}${attrs}>${body}</${el.name}>`;
}

export function serializeXml(doc: XmlDoc): string {
  const pre = doc.prolog
    .map((n) => (n.kind === "el" ? serializeElement(n) : n.raw))
    .join("");
  const post = doc.epilog
    .map((n) => (n.kind === "el" ? serializeElement(n) : n.raw))
    .join("");
  return pre + serializeElement(doc.root) + post;
}
