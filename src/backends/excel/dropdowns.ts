/** Our dropdowns in a file (excel LLD §8.2): a list from column A of another tab, on one column. */
import { sameTitle } from "../ops/tabs";
import {
  MAX_ROW,
  parseArea,
  parseSqref,
  printSqref,
  without,
  type Area,
} from "./ooxml/refs";
import type { Worksheet } from "./ooxml/worksheet";
import { appendTo, escape, setAttr, type Edit, type El } from "./ooxml/xml";

export interface Dropdown {
  /** Column with the dropdown, from 1. */
  col: number;
  /** Tab whose column A is the list. */
  source: string;
  /** Last row of the list; null: no dropdown of ours belongs here. */
  lastRow: number | null;
}

interface Validation {
  el: El;
  /** Its block; Excel moves lists from other tabs into the `extLst` form. */
  block: El;
  areas: Area[];
  ours: boolean;
  source: string;
}

const quoteTab = (title: string): string =>
  /^[A-Za-z_][A-Za-z0-9_.]*$/.test(title)
    ? title
    : `'${title.replaceAll("'", "''")}'`;

/** The tab and last row of a formula that is nothing but rows of one tab's column A. */
function listSource(formula: string): { tab: string; area: Area } | null {
  const cut = formula.lastIndexOf("!");
  if (cut < 0) return null;
  const area = parseArea(formula.slice(cut + 1));
  if (area === null || area.left !== 1 || area.right !== 1) return null;
  const tab = formula
    .slice(0, cut)
    .trim()
    .replace(/^=/, "")
    .replace(/^'([\s\S]*)'$/, "$1")
    .replaceAll("''", "'");
  return { tab, area };
}

function validations(sheet: Worksheet, d: Dropdown): Validation[] {
  const out: Validation[] = [];
  for (const block of sheet.frame.descendants()) {
    if (block.name !== "dataValidations") continue;
    for (const el of block.all("dataValidation")) {
      const areas =
        parseSqref(el.attr("sqref") ?? el.child("sqref")?.text ?? "") ?? [];
      const f = el.child("formula1");
      const source = f?.child("f")?.text ?? f?.text ?? "";
      const list = listSource(source);
      out.push({
        el,
        block,
        areas,
        source,
        ours:
          el.attr("type") === "list" &&
          list !== null &&
          sameTitle(list.tab, d.source) &&
          areas.length > 0 &&
          areas.every((a) => a.left === d.col && a.right === d.col),
      });
    }
  }
  return out;
}

/** The cells our dropdown takes: the whole column but for cells the user validates; empty when none. */
function ownAreas(all: readonly Validation[], d: Dropdown): Area[] {
  if (d.lastRow === null) return [];
  let areas: Area[] = [{ top: 2, bottom: MAX_ROW, left: d.col, right: d.col }];
  for (const v of all)
    if (!v.ours)
      for (const taken of v.areas)
        areas = areas.flatMap((a) => without(a, taken));
  return areas;
}

const listFormula = (d: Dropdown): string =>
  `${quoteTab(d.source)}!$A$2:$A$${Math.max(2, d.lastRow ?? 2)}`;

export function dropdownInPlace(sheet: Worksheet, d: Dropdown): boolean {
  const all = validations(sheet, d);
  const ours = all.filter((v) => v.ours);
  const areas = ownAreas(all, d);
  if (areas.length === 0) return ours.length === 0;
  const [only] = ours;
  if (only === undefined || ours.length > 1) return false;
  const list = listSource(only.source);
  return (
    printSqref(only.areas) === printSqref(areas) &&
    list?.area.top === 2 &&
    list.area.bottom === Math.max(2, d.lastRow ?? 2)
  );
}

export function replaceDropdown(sheet: Worksheet, d: Dropdown): void {
  const all = validations(sheet, d);
  const areas = ownAreas(all, d);
  const p = sheet.prefix;
  removeAll(
    sheet,
    all.filter((v) => v.ours),
  );
  if (areas.length === 0) return;
  const xml = `<${p}dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${printSqref(areas)}"><${p}formula1>${escape(listFormula(d))}</${p}formula1></${p}dataValidation>`;
  const block = sheet.frame.child("dataValidations");
  if (block === undefined)
    sheet.insertBlock(
      "dataValidations",
      `<${p}dataValidations count="1">${xml}</${p}dataValidations>`,
    );
  else
    sheet.editFrame([
      setAttr(block, "count", String(block.children.length + 1)),
      appendTo(block, xml),
    ]);
}

/** Removes validations; a block left empty goes too, with the extension that held it. */
function removeAll(sheet: Worksheet, gone: readonly Validation[]): void {
  const list = sheet.frame.child("extLst");
  sheet.editFrame(
    [...new Set(gone.map((v) => v.block))].flatMap((block): Edit[] => {
      const els = gone.filter((v) => v.block === block).map((v) => v.el);
      const cut = (e: El): Edit => ({ start: e.start, end: e.end, text: "" });
      const left = block.children.length - els.length;
      if (left > 0)
        return [setAttr(block, "count", String(left)), ...els.map(cut)];
      const holder = list?.children.find((ext) => ext.children.includes(block));
      if (holder === undefined || holder.children.length > 1)
        return [cut(block)];
      return [cut(list && list.children.length === 1 ? list : holder)];
    }),
  );
}
