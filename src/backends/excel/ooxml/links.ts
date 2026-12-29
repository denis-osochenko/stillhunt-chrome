/** The hyperlink behind a cell (excel LLD §4). */
import { formatRange, parseRange, type CellRange } from "./refs";
import type { Sheet } from "./sheet";
import type { Workbook } from "./workbook";
import { attr, child, childrenOf, setAttr, type XmlElement } from "./xml";

const ADDRESS = /^(https?:\/\/|mailto:)\S+$/i;

/** What is left of a range without one of its cells. */
function without(range: CellRange, row: number, col: number): CellRange[] {
  const { top, bottom, left, right } = range;
  return [
    { ...range, bottom: row - 1 },
    { ...range, top: row + 1 },
    { top: row, bottom: row, left, right: col - 1 },
    { top: row, bottom: row, left: col + 1, right },
  ].filter(
    (r) =>
      r.top <= r.bottom &&
      r.left <= r.right &&
      r.top >= top &&
      r.bottom <= bottom,
  );
}

/** Points the hyperlink of a cell at a new address, or takes it away when that is none. A cell without one gets none. */
export function pointLink(
  wb: Workbook,
  sheet: Sheet,
  row: number,
  col: number,
  address: string,
): void {
  const holds = (link: XmlElement) => {
    const r = parseRange(attr(link, "ref") ?? "");
    return r &&
      r.top <= row &&
      row <= r.bottom &&
      r.left <= col &&
      col <= r.right
      ? r
      : null;
  };
  const list = child(sheet.peek(), "hyperlinks");
  if (!list || !childrenOf(list).some(holds)) return;
  const root = sheet.root();
  list.children = list.children.flatMap((link) => {
    const range = link.kind === "element" ? holds(link) : null;
    if (!range || link.kind !== "element") return [link];
    const at = (r: CellRange): XmlElement => {
      const copy = { ...link, attrs: [...link.attrs] };
      setAttr(copy, "ref", formatRange(r));
      return copy;
    };
    const kept = without(range, row, col).map(at);
    const id = link.attrs.find(([name]) => name.endsWith(":id"))?.[0];
    if (id === undefined || !ADDRESS.test(address)) return kept;
    const moved = at({ top: row, bottom: row, left: col, right: col });
    // These speak of the old address.
    for (const name of ["location", "tooltip", "display"])
      setAttr(moved, name, null);
    setAttr(moved, id, wb.parts.relate(sheet.path, "hyperlink", address, true));
    return [...kept, moved];
  });
  // An empty list is not valid.
  if (childrenOf(list).length === 0)
    root.children = root.children.filter((el) => el !== list);
}
