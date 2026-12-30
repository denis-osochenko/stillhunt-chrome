/** Edits of single attributes and texts for a row map (excel LLD §6.3); an edit is made only when something changes. */
import { unsupported } from "./error";
import { WHAT } from "./move-formulas";
import {
  parseArea,
  parseCell,
  parseSqref,
  printArea,
  printSqref,
  type Area,
} from "./refs";
import { mapAreas, RowMap } from "./row-map";
import { setAttr, setText, type Edit, type El } from "./xml";

export class RowEdits {
  constructor(readonly map: RowMap) {}

  formulaText(el: El, edits: Edit[], fn: (formula: string) => string): void {
    const before = el.text;
    const after = fn(before);
    if (after !== before) edits.push(setText(el, after));
  }

  formulaAttr(
    el: El,
    name: string,
    edits: Edit[],
    fn: (formula: string) => string,
  ): void {
    const before = el.attr(name);
    if (before === undefined) return;
    const after = fn(before);
    if (after !== before) edits.push(setAttr(el, name, after));
  }

  areaAttr(
    el: El,
    name: string,
    edits: Edit[],
    fn: (a: Area) => { top: number; bottom: number } | null,
    what: string = WHAT.table,
  ): void {
    const text = el.attr(name);
    if (text === undefined) return;
    const area = parseArea(text);
    if (area === null) throw unsupported(WHAT.unknown);
    const next = fn(area);
    if (next === null) throw unsupported(what);
    if (next.top !== area.top || next.bottom !== area.bottom)
      edits.push(setAttr(el, name, printArea({ ...area, ...next })));
  }

  cellAttr(el: El, name: string, edits: Edit[]): void {
    const at = parseCell(el.attr(name) ?? "");
    if (at === null) return;
    const row = this.map.mapRow(at.row);
    if (row !== at.row)
      edits.push(
        setAttr(
          el,
          name,
          printArea({ top: row, bottom: row, left: at.col, right: at.col }),
        ),
      );
  }

  /** A filter, table or sort with everything of it that names its rows. */
  list(el: El, edits: Edit[], stretch: boolean): void {
    const fn = (a: Area) => this.map.mapList(a, stretch);
    this.areaAttr(el, "ref", edits, fn);
    for (const d of el.descendants())
      if (["autoFilter", "sortState", "sortCondition"].includes(d.name))
        this.areaAttr(d, "ref", edits, fn);
  }

  /** Writes the areas at their new rows; how far their top left cell moved. */
  moveSqref(text: string, write: (text: string) => void): number {
    const areas = parseSqref(text);
    if (areas === null) throw unsupported(WHAT.unknown);
    const before = mapAreas(areas, RowMap.still(this.map.last));
    const after = mapAreas(areas, this.map);
    if (printSqref(before) === printSqref(after)) return 0;
    write(printSqref(after));
    const top = (list: Area[]): number => Math.min(...list.map((a) => a.top));
    return top(after) - top(before);
  }
}
