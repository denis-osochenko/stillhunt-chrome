/** Shared strings and the `_xHHHH_` escaping of characters XML cannot hold (excel LLD §4.3). */
import { child, elements, textOf, type XmlElement } from "./xml";

export const decodeString = (s: string): string =>
  s.includes("_x")
    ? s.replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
    : s;

const hex = (c: string): string =>
  `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`;

const UNWRITABLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export const encodeString = (s: string): string =>
  s.replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_").replace(UNWRITABLE, hex);

/** The text of an `<si>` or `<is>`: plain or rich runs joined; phonetic readings left out. */
export function richText(el: XmlElement | undefined): string {
  if (el === undefined) return "";
  let out = textOf(child(el, "t"));
  for (const run of elements(el, "r")) out += textOf(child(run, "t"));
  return decodeString(out);
}
