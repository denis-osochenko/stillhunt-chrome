/**
 * Reads and writes the value of one cell. Text is kept as the XML escapes it
 * in the file: `_xHHHH_` for control characters (excel HLD §4).
 */
import {
  attr,
  child,
  childrenOf,
  element,
  escapeXml,
  isElement,
  localName,
  prefixOf,
  setAttr,
  textOf,
  type XmlElement,
} from "../container/xml";
import type { Cell } from "@/tracker/parse";

/** Children a write replaces: the formula, the value and inline text. */
const REPLACED = new Set(["f", "v", "is"]);

/** An escape `_xHHHH_` in stored text. */
const ESCAPED = /_x([0-9A-Fa-f]{4})_/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f]|\r/g;
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function unescapeText(s: string): string {
  return s.indexOf("_x") < 0
    ? s
    : s.replace(ESCAPED, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
}

function escapeText(s: string): string {
  const text = s
    .replace(/\r\n/g, "\n")
    .replace(LONE_SURROGATE, "\uFFFD")
    // A literal `_xHHHH_` becomes `_x005F_xHHHH_`, so it reads back as written.
    .replace(ESCAPED, "_x005F_x$1_");
  return text.replace(
    CONTROL,
    (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
  );
}

/** The text of a rich string (`si` or `is`): its runs joined, phonetic runs skipped. */
function richText(el: XmlElement): string {
  let out = "";
  for (const n of el.children) {
    if (!isElement(n)) continue;
    const local = localName(n.name);
    if (local === "t") out += textOf(n);
    else if (local === "r") {
      const t = child(n, "t");
      if (t) out += textOf(t);
    }
  }
  return unescapeText(out);
}

/** The strings of the shared string table, in index order. */
export function readSharedStrings(root: XmlElement): string[] {
  return childrenOf(root, "si").map(richText);
}

/** The value of a cell element. Empty or missing values read as null. */
export function readCell(c: XmlElement, shared: readonly string[]): Cell {
  const type = attr(c, "t") ?? "n";
  const v = child(c, "v");
  if (type === "inlineStr") {
    const is = child(c, "is");
    return is ? richText(is) : null;
  }
  if (!v) return null;
  const text = textOf(v);
  switch (type) {
    case "n": {
      if (text === "") return null;
      const num = Number(text);
      return Number.isFinite(num) ? num : null;
    }
    case "b":
      return text === "" ? null : text === "1" || text === "true";
    case "s":
      return shared[Number(text)] ?? null;
    case "str":
      return unescapeText(text);
    case "e":
    case "d":
      return text === "" ? null : text;
    default:
      return null;
  }
}

/**
 * Replaces the value of a cell, keeping its style. The formula, the value and
 * the metadata of a dynamic array go first; text goes out as an inline string.
 */
export function writeCell(c: XmlElement, value: Cell): void {
  const prefix = prefixOf(c.name);
  // cm and vm are attributes of the cell: dynamic array and value metadata.
  setAttr(c, "cm", undefined);
  setAttr(c, "vm", undefined);
  const kept = c.children.filter(
    (n) => !(isElement(n) && REPLACED.has(localName(n.name))),
  );
  let content: XmlElement | undefined;
  if (value === null || value === "") {
    setAttr(c, "t", undefined);
  } else if (typeof value === "boolean") {
    setAttr(c, "t", "b");
    content = element(prefix + "v", {}, [value ? "1" : "0"]);
  } else if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new RangeError(`cell value ${value} is not finite`);
    setAttr(c, "t", undefined);
    content = element(prefix + "v", {}, [String(value)]);
  } else {
    setAttr(c, "t", "inlineStr");
    const t = element(prefix + "t", { "xml:space": "preserve" }, [
      escapeXml(escapeText(value)),
    ]);
    content = element(prefix + "is", {}, [t]);
  }
  c.children = content ? [content, ...kept] : kept;
}
