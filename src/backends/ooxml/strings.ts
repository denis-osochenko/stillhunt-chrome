// The shared string table (read only; what we write is inline, excel HLD §5.2).
import {
  child,
  decodeX,
  elements,
  localName,
  textOf,
  type XmlElement,
} from "./xml";

/** The text of an `si` or `is`: rich text runs joined, phonetic text left out. */
export function richText(e: XmlElement): string {
  let out = "";
  for (const c of elements(e)) {
    const name = localName(c.name);
    if (name === "t") out += textOf(c);
    else if (name === "r") {
      const t = child(c, "t");
      if (t) out += textOf(t);
    }
  }
  return decodeX(out);
}

export const sharedStrings = (root: XmlElement): string[] =>
  elements(root, "si").map(richText);
