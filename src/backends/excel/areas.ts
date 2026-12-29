/** The areas an `sqref` lists. */
import { MAX_ROW } from "./ooxml/formula-tokens";
import { type CellRange, parseRange } from "./ooxml/refs";
import { attr, type XmlElement } from "./ooxml/xml";

export const sqrefParts = (el: XmlElement | string): string[] =>
  (typeof el === "string" ? el : (attr(el, "sqref") ?? ""))
    .split(/\s+/)
    .filter(Boolean);

/** Also whole columns ("D:D") and rows ("2:3"), which `parseRange` leaves out. */
export function areaOf(ref: string): CellRange | null {
  const columns = /^\$?([A-Z]+):\$?([A-Z]+)$/i.exec(ref);
  if (columns) return parseRange(`${columns[1]}1:${columns[2]}${MAX_ROW}`);
  const rows = /^\$?(\d+):\$?(\d+)$/.exec(ref);
  if (rows) return parseRange(`A${rows[1]}:XFD${rows[2]}`);
  return parseRange(ref);
}
