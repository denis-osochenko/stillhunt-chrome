/** Cell values in the file (<c> elements) and their Cell form in the document; dates as LocalDate strings. */
import {
  serialToLocalDate,
  localDateToSerial,
  toLocalDate,
} from "@/tracker/dates";
import { TrackerError } from "@/errors";
import type { Cell } from "@/tracker/parse";
import { parseCell } from "./refs";
import {
  appendChild,
  attr,
  childElement,
  elementChildren,
  newElement,
  newText,
  removeAttr,
  setChildren,
  textOf,
  type XmlDoc,
  type XmlElement,
} from "./xml";

/** The text of one shared string or inline string: its <t> runs, without phonetic hints. */
export function richText(si: XmlElement): string {
  let out = "";
  for (const c of si.children) {
    if (c.kind !== "el") continue;
    if (c.name === "t" || c.name.endsWith(":t")) out += textOf(c);
    else if (c.name === "r" || c.name.endsWith(":r")) {
      for (const t of elementChildren(c, "t")) out += textOf(t);
    }
  }
  return out;
}

/** The shared string table, in index order. */
export function sharedStrings(doc: XmlDoc | undefined): string[] {
  if (doc === undefined) return [];
  return elementChildren(doc.root, "si").map(richText);
}

/** The value a cell holds: text, a number, or a boolean; blank is "". Formula cells give their saved result. */
export function readCellValue(c: XmlElement, sst: readonly string[]): Cell {
  const type = attr(c, "t") ?? "n";
  const v = childElement(c, "v");
  const raw = v === undefined ? "" : textOf(v);
  if (type === "inlineStr") {
    const is = childElement(c, "is");
    return is === undefined ? "" : richText(is);
  }
  if (type === "s") return sst[Number(raw)] ?? "";
  if (type === "str" || type === "e") return raw;
  if (type === "b") return raw === "1" || raw === "true";
  if (raw.trim() === "") return "";
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
}

/** The position of a cell element: 1-based row, 0-based column, from its r attribute. */
export function cellPosition(
  c: XmlElement,
): { row: number; col: number } | undefined {
  const r = attr(c, "r");
  if (r === undefined) return undefined;
  const ref = parseCell(r);
  return ref === null ? undefined : { row: ref.row, col: ref.col };
}

export function isBlank(v: Cell | undefined): boolean {
  return v === null || v === undefined || v === "";
}

/** Equal as cells of a table: blanks match each other; otherwise the values are identical. */
export function sameCell(a: Cell | undefined, b: Cell | undefined): boolean {
  if (isBlank(a) && isBlank(b)) return true;
  return a === b;
}

/**
 * The characters XML 1.0 cannot hold: the C0 controls other than tab, line feed and carriage return, U+FFFE,
 * U+FFFF and an unpaired surrogate. Excel refuses such a file, and a numeric reference is not allowed for them either.
 */
const NOT_XML_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

/**
 * Replaces a cell's content with `value` (the style is left to the caller).
 * A text value is an inline string; a date in a date column (a LocalDate
 * string) is its serial number; a blank value leaves the cell empty. A text
 * with a character XML cannot hold is refused before the cell changes.
 */
export function setCellContent(
  c: XmlElement,
  value: Cell | undefined,
  date: boolean,
): void {
  if (typeof value === "string" && NOT_XML_CHAR.test(value))
    throw new TrackerError(
      "SchemaInvalid",
      "contains a character a spreadsheet cannot hold",
    );
  setChildren(c, []);
  removeAttr(c, "t");
  if (isBlank(value)) return;
  if (typeof value === "number") {
    appendChild(c, newElement("v", {}, [newText(String(value))]));
    return;
  }
  if (typeof value === "boolean") {
    c.attrs.push({ name: "t", value: "b", quote: '"' });
    appendChild(c, newElement("v", {}, [newText(value ? "1" : "0")]));
    return;
  }
  const text = String(value);
  const day = date ? toLocalDate(text) : undefined;
  if (day !== undefined) {
    appendChild(
      c,
      newElement("v", {}, [newText(String(localDateToSerial(day)))]),
    );
    return;
  }
  c.attrs.push({ name: "t", value: "inlineStr", quote: '"' });
  appendChild(
    c,
    newElement("is", {}, [
      newElement("t", { "xml:space": "preserve" }, [newText(text)]),
    ]),
  );
}

/**
 * The text a sheet shows for a number or boolean: TRUE or FALSE; a number in a date style as its date
 * (yyyy-mm-dd, the time dropped); any other number as General, to 11 significant digits.
 */
export function shownText(value: number | boolean, date: boolean): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (date) return serialToLocalDate(value);
  return String(Number(value.toPrecision(11)));
}

/** A date column's serial number as the LocalDate string the document holds; other values are unchanged. */
export function fromFileValue(v: Cell, date: boolean): Cell {
  if (date && typeof v === "number") return serialToLocalDate(v);
  return v;
}
