/** A1 references and the value of one `<c>` (excel LLD §4.3). */
import { encodeString, richText } from "./strings";
import {
  attr,
  child,
  createElement,
  removeAttr,
  setAttr,
  textOf,
  type XmlElement,
} from "./xml";

export type CellValue = string | number | boolean | null;

export interface CellRead {
  value: CellValue;
  /** The cell holds a formula; `value` is its cached result. */
  formula: boolean;
  /** Index into the workbook's cell styles. */
  style: number;
}

export const MAX_ROW = 1_048_576;
export const MAX_COLUMN = 16_384;

export function columnName(index0: number): string {
  let n = index0 + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function columnIndex(name: string): number {
  let n = 0;
  for (const c of name.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export const cellRef = (row: number, col: number): string =>
  `${columnName(col)}${row}`;

export function parseRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref);
  if (m === null) return null;
  return { col: columnIndex(m[1] as string), row: Number(m[2]) };
}

export function readCell(
  c: XmlElement,
  shared: (index: number) => string,
): CellRead {
  const type = attr(c, "t") ?? "n";
  const style = Number(attr(c, "s") ?? 0);
  const formula = child(c, "f") !== undefined;
  const v = child(c, "v");
  let value: CellValue = null;
  if (type === "inlineStr") value = richText(child(c, "is"));
  else if (v !== undefined) {
    const raw = textOf(v);
    if (type === "s") value = shared(Number(raw));
    else if (type === "str" || type === "e" || type === "d") value = raw;
    else if (type === "b") value = raw === "1" || raw === "true";
    else if (raw !== "") value = Number(raw);
  }
  return { value, formula, style };
}

/**
 * Replaces the cell's value: text as an inline string (never a formula), a
 * number as is, nothing for "". The style stays.
 */
export function writeCell(c: XmlElement, value: string | number): void {
  for (const name of ["t", "cm", "vm", "ph"]) removeAttr(c, name);
  c.children = [];
  if (value === "") return;
  if (typeof value === "number") {
    c.children.push(createElement(c, "v", {}, String(value)));
    return;
  }
  setAttr(c, "t", "inlineStr");
  const t = createElement(c, "t", {}, encodeString(value));
  setAttr(t, "xml:space", "preserve");
  c.children.push(createElement(c, "is", {}, [t]));
}

export interface Range {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function parseRange(text: string): Range | null {
  const [a = "", b] = text.split(":");
  const from = parseRef(a);
  const to = b === undefined ? from : parseRef(b);
  if (!from || !to) return null;
  return { left: from.col, right: to.col, top: from.row, bottom: to.row };
}

export function renderRange({ left, right, top, bottom }: Range): string {
  const a = cellRef(top, left);
  const b = cellRef(bottom, right);
  return a === b ? a : `${a}:${b}`;
}
