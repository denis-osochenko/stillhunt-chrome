/** A cell's hyperlink after the cell's text changes (excel LLD §4.3). */
import { parseRange, renderRange, type Range } from "./cells";
import type { XlsxPackage } from "./package";
import type { Worksheet } from "./sheet";
import {
  attr,
  child,
  cloneElement,
  elements,
  removeAttr,
  removeChild,
  setAttr,
  type XmlElement,
} from "./xml";

/** The longest address Excel takes. */
const ADDRESS_MAX = 2079;

/** The text as an address Excel can open; undefined when it is none. */
function address(text: string): string | undefined {
  if (!/^(https?|mailto):/i.test(text)) return undefined;
  try {
    const { href } = new URL(text);
    return href.length <= ADDRESS_MAX ? href : undefined;
  } catch {
    return undefined;
  }
}

/** The areas of `range` without one cell of it. */
function around(range: Range, row: number, col: number): Range[] {
  const { left, right, top, bottom } = range;
  return [
    { left, right, top, bottom: row - 1 },
    { left, right: col - 1, top: row, bottom: row },
    { left: col + 1, right, top: row, bottom: row },
    { left, right, top: row + 1, bottom },
  ].filter((r) => r.left <= r.right && r.top <= r.bottom);
}

/** The attribute holding the relationship id, under whatever prefix. */
const idName = (link: XmlElement): string | undefined =>
  link.attrs.find((a) => a.name.endsWith(":id"))?.name;

function copyAt(link: XmlElement, range: Range): XmlElement {
  const copy = cloneElement(link);
  setAttr(copy, "ref", renderRange(range));
  for (const a of copy.attrs)
    if (a.name.endsWith(":uid")) removeAttr(copy, a.name);
  return copy;
}

/**
 * A hyperlink of the cell follows its text from `before` to `after`: it points
 * at the new address, or goes when the text is none. Only a job's link
 * (`isLink`) and a link that pointed where the old text said are touched; on
 * other cells the words and the address are separate things.
 */
export function followLink(
  pkg: XlsxPackage,
  sheet: Worksheet,
  row: number,
  col: number,
  before: string,
  after: string,
  isLink: boolean,
): void {
  const list = child(sheet.root, "hyperlinks");
  if (!list || before === after) return;
  const released = new Set<string>();
  for (const link of elements(list, "hyperlink")) {
    const range = parseRange(attr(link, "ref") ?? "");
    if (!range || row < range.top || row > range.bottom) continue;
    if (col < range.left || col > range.right) continue;
    const name = idName(link);
    const id = name === undefined ? undefined : attr(link, name);
    const rel = pkg.rels(sheet.path).find((r) => r.id === id);
    const place = attr(link, "location");
    const old = rel?.external
      ? rel.target + (place === undefined ? "" : `#${place}`)
      : undefined;
    const typed = address(before);
    const followed = typed !== undefined && old !== undefined;
    if (!isLink && !(followed && address(old) === typed)) continue;

    const parts = around(range, row, col).map((r) => copyAt(link, r));
    const next = address(after);
    if (name !== undefined && rel?.external && next !== undefined) {
      const own = copyAt(link, {
        left: col,
        right: col,
        top: row,
        bottom: row,
      });
      setAttr(own, name, pkg.addRel(sheet.path, "hyperlink", next, true));
      for (const stale of ["location", "display", "tooltip"])
        removeAttr(own, stale);
      parts.push(own);
    }
    list.children.splice(list.children.indexOf(link), 1, ...parts);
    if (id !== undefined) released.add(id);
  }
  const left = elements(list, "hyperlink");
  for (const id of released)
    if (!left.some((l) => attr(l, idName(l) ?? "") === id))
      pkg.removeRel(sheet.path, id);
  if (left.length === 0) removeChild(sheet.root, list);
}
