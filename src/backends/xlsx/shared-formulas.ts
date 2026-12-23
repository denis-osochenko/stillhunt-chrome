/**
 * Shared formulas (one master formula copied down a block) made explicit, so
 * that each cell holds its own text. Needed before rows move: a copy of a
 * master below a moved row would otherwise point at the wrong job.
 */
import { translateFormula } from "./refs";
import { cellPosition } from "./cell-values";
import {
  attr,
  childElement,
  elementChildren,
  newText,
  removeAttr,
  setChildren,
  textOf,
  type XmlElement,
} from "./xml";

interface Master {
  row: number;
  col: number;
  text: string;
}

function formulasOf(
  sheetData: XmlElement,
): { cell: XmlElement; f: XmlElement; row: number; col: number }[] {
  const out: { cell: XmlElement; f: XmlElement; row: number; col: number }[] =
    [];
  for (const row of elementChildren(sheetData, "row")) {
    for (const cell of elementChildren(row, "c")) {
      const f = childElement(cell, "f");
      const pos = cellPosition(cell);
      if (f !== undefined && pos !== undefined)
        out.push({ cell, f, row: pos.row, col: pos.col });
    }
  }
  return out;
}

/**
 * Makes every shared formula of the sheet explicit. With `keep`, only the
 * groups whose master text satisfies it are expanded.
 */
export function expandSharedFormulas(
  sheetData: XmlElement,
  keep: (text: string) => boolean = () => true,
): void {
  const found = formulasOf(sheetData);
  const masters = new Map<string, Master>();
  for (const { f, row, col } of found) {
    if (attr(f, "t") !== "shared" || attr(f, "ref") === undefined) continue;
    const text = textOf(f);
    if (text === "") continue;
    masters.set(attr(f, "si") ?? "", { row, col, text });
  }
  for (const { f, row, col } of found) {
    if (attr(f, "t") !== "shared") continue;
    const si = attr(f, "si") ?? "";
    const master = masters.get(si);
    if (master === undefined)
      throw new Error(`shared formula ${si} has no master`);
    if (!keep(master.text)) continue;
    const text = translateFormula(
      master.text,
      row - master.row,
      col - master.col,
    );
    removeAttr(f, "t");
    removeAttr(f, "ref");
    removeAttr(f, "si");
    setChildren(f, [newText(text)]);
  }
}
