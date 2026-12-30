/** Cell elements to values and back (excel LLD §4.4, §4.5). */
import {
  decodeEscapes,
  encodeEscapes,
  richText,
  type SharedStrings,
} from "./strings";
import { escape, type El } from "./xml";

export type CellValue = string | number | boolean | null;

/** The cell's value; a formula cell gives the result last saved. */
export function readCell(el: El, strings: SharedStrings): CellValue {
  const type = el.attr("t") ?? "n";
  if (type === "inlineStr") {
    const is = el.child("is");
    return is === undefined ? "" : richText(is);
  }
  const v = el.child("v")?.text;
  if (v === undefined || (v === "" && type !== "str")) return "";
  switch (type) {
    case "s":
      return strings.at(Number(v));
    case "str":
    case "e":
      return decodeEscapes(v);
    case "b":
      return v.trim() === "1" || v.trim().toLowerCase() === "true";
    case "d":
      return v.trim().slice(0, 10);
    default: {
      const n = Number(v);
      return Number.isFinite(n) ? n : v;
    }
  }
}

/** A cell with `value`: text stays text whatever it looks like, `""` and null leave only the style. */
export function cellXml(
  prefix: string,
  ref: string,
  style: number,
  value: CellValue,
): string {
  const c = `${prefix}c`;
  const attrs = ` r="${ref}"${style > 0 ? ` s="${style}"` : ""}`;
  if (value === null || value === "") return `<${c}${attrs}/>`;
  if (typeof value === "number")
    return `<${c}${attrs}><${prefix}v>${value}</${prefix}v></${c}>`;
  if (typeof value === "boolean")
    return `<${c}${attrs} t="b"><${prefix}v>${value ? 1 : 0}</${prefix}v></${c}>`;
  return `<${c}${attrs} t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${escape(encodeEscapes(value))}</${prefix}t></${prefix}is></${c}>`;
}
