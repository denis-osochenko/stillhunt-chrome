/** What a cell of the file holds, and how a value is written into one. */
import { localDateToSerial, toLocalDate } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import type { XmlElement } from "./xml";

/** Days between the two date systems a workbook can use. */
export const DAYS_1904 = 1462;

/** `_x000D_` stands for a character XML cannot hold; a literal `_x…_` is written with its own underscore escaped. */
const ESCAPED = /_x([\dA-Fa-f]{4})_/g;
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

const unescapeText = (s: string): string =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(ESCAPED, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );

const escapeCode = (c: string): string =>
  `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`;

const escapeText = (s: string): string =>
  s.replace(/_(?=x[\dA-Fa-f]{4}_)/g, "_x005F_").replace(NOT_XML, escapeCode);

/** The text of a string item: one run or several with their own fonts; phonetic hints are not part of it. */
export function itemText(item: XmlElement): string {
  let out = "";
  for (const el of item.elements())
    if (el.name === "t") out += el.text;
    else if (el.name === "r") out += el.first("t")?.text ?? "";
  return unescapeText(out);
}

/** An ISO date and time as the number a cell shows; null when it is none. */
function isoSerial(s: string): number | null {
  const m = /^(\d{4}-\d\d-\d\d)(?:T(\d\d):(\d\d)(?::(\d\d(?:\.\d+)?))?)?/.exec(
    s,
  );
  if (m === null || toLocalDate(m[1] as string) === undefined) return null;
  const [h, min, sec] = [m[2], m[3], m[4]].map((v) => Number(v ?? 0));
  return (
    localDateToSerial(m[1] as string) +
    ((h ?? 0) * 3600 + (min ?? 0) * 60 + (sec ?? 0)) / 86_400
  );
}

/** The value of a cell; a formula cell gives its last saved result. Null for an empty one. */
export function readValue(cell: XmlElement, strings: readonly string[]): Cell {
  const type = cell.attr("t") ?? "n";
  if (type === "inlineStr") {
    const item = cell.first("is");
    return item ? itemText(item) : null;
  }
  const raw = cell.first("v")?.text;
  if (raw === undefined) return null;
  switch (type) {
    case "s":
      return strings[Number(raw)] ?? null;
    case "str":
      return unescapeText(raw);
    case "b":
      return raw.trim() === "1" || raw.trim() === "true";
    case "e":
      return raw;
    case "d":
      return isoSerial(raw.trim()) ?? raw;
    default: {
      const n = Number(raw);
      return raw.trim() === "" ? null : Number.isNaN(n) ? raw : n;
    }
  }
}

/** Puts a value into a cell in place of what it held; its style stays. */
export function writeValue(
  cell: XmlElement,
  value: string | number | null,
): void {
  // The formula, and the marks of a dynamic array or a picture in the cell, belong to the old content.
  for (const name of ["t", "cm", "vm"]) cell.set(name, null);
  cell.children.splice(0, cell.children.length);
  if (value === null || value === "") return;
  if (typeof value === "number") {
    const v = cell.make("v");
    v.text = String(value);
    cell.children.push(v);
    return;
  }
  cell.set("t", "inlineStr");
  const text = cell.make("t", { "xml:space": "preserve" });
  text.text = escapeText(value);
  const item = cell.make("is");
  item.children.push(text);
  cell.children.push(item);
}
