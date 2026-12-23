/**
 * The tracker's own conditional formats (colour rules) and dropdowns on the
 * tracker's tabs: what they must be, how they are recognised in a file, and
 * how they are replaced. The rules come from the same functions as the
 * Google Sheets backend (`ruleSpecs`, `ruleFormula`), so both files look alike.
 */
import { headerWidth, ruleSpecs } from "@/tracker/colors";
import { columnLetter, isOurFormula, ruleFormula } from "@/tracker/formulas";
import type { CategoryDef, LabelDef } from "@/tracker/types";
import { colLetters, MAX_ROW } from "./refs";
import type { StyleSheet } from "./styles";
import {
  appendChild,
  attr,
  childElement,
  elementChildren,
  insertOrdered,
  newElement,
  newText,
  removeChild,
  setAttr,
  textOf,
  type XmlElement,
} from "./xml";
import { WORKSHEET_ORDER } from "./worksheet";

/** A colour rule: the cells of `sqref` whose formula holds are filled with `color` (six hex digits). */
export interface ColourRule {
  sqref: string;
  formula: string;
  color: string;
}

/** A list dropdown: `sqref` offers the values of `formula` (a range on another tab). */
export interface Dropdown {
  sqref: string;
  formula: string;
}

/** The Status column's dropdown source (Statuses column A from row 2). */
export const STATUS_SOURCE = `Statuses!$A$2:$A$${MAX_ROW}`;
/** The Category dropdown's source (Categories column A from row 2). */
export const CATEGORY_SOURCE = `Categories!$A$2:$A$${MAX_ROW}`;

const SOURCE = /^(Statuses|Categories)!\$A\$\d+:\$A(\$\d+)?$/;

/** The colour rules a tracker must have: one per coloured category, over the header's width. */
export function desiredColourRules(
  labels: readonly LabelDef[],
  categories: readonly CategoryDef[],
  statusCol: number,
  header: readonly unknown[],
): ColourRule[] {
  const width = headerWidth([...header]);
  if (width < 1) return [];
  const sqref = `A1:${colLetters(width - 1)}${MAX_ROW}`;
  const letter = columnLetter(statusCol);
  return ruleSpecs(labels, categories).map((spec) => ({
    sqref,
    formula: ruleFormula(spec, letter),
    color: spec.color.replace("#", "").toUpperCase(),
  }));
}

/** The dropdown on a tab's column `col` from row 2 (`formula` is its source). */
export function dropdownFor(col: string, formula: string): Dropdown {
  return { sqref: `${col}2:${col}${MAX_ROW}`, formula };
}

function cfRules(cf: XmlElement): XmlElement[] {
  return elementChildren(cf, "cfRule");
}

/** The formula of a cfRule (its <formula> text). */
function ruleFormulaText(rule: XmlElement): string {
  const f = childElement(rule, "formula");
  return f === undefined ? "" : textOf(f);
}

/** Our colour rules in a sheet, in file order. */
export function currentColourRules(
  sheet: XmlElement,
  styles: StyleSheet,
): ColourRule[] {
  const out: ColourRule[] = [];
  for (const cf of elementChildren(sheet, "conditionalFormatting")) {
    for (const rule of cfRules(cf)) {
      const formula = ruleFormulaText(rule);
      if (attr(rule, "type") !== "expression" || !isOurFormula(formula))
        continue;
      const dxf = Number(attr(rule, "dxfId") ?? -1);
      out.push({
        sqref: attr(cf, "sqref") ?? "",
        formula,
        color: styles.dxfHex(dxf) ?? "",
      });
    }
  }
  return out;
}

export function sameColourRules(
  a: readonly ColourRule[],
  b: readonly ColourRule[],
): boolean {
  return (
    a.length === b.length &&
    a.every((r, i) => {
      const o = b[i];
      return (
        o !== undefined &&
        r.sqref === o.sqref &&
        r.formula === o.formula &&
        r.color === o.color
      );
    })
  );
}

/** Removes our colour rules and adds `rules` after the sheet's other conditional formats. */
export function setColourRules(
  sheet: XmlElement,
  rules: readonly ColourRule[],
  styles: StyleSheet,
): void {
  for (const cf of elementChildren(sheet, "conditionalFormatting")) {
    const ours = cfRules(cf).filter((r) => isOurFormula(ruleFormulaText(r)));
    for (const r of ours) {
      if (cfRules(cf).length === 1) removeChild(sheet, cf);
      else removeChild(cf, r);
    }
  }
  let priority = 0;
  for (const cf of elementChildren(sheet, "conditionalFormatting")) {
    for (const r of cfRules(cf))
      priority = Math.max(priority, Number(attr(r, "priority") ?? 0));
  }
  for (const rule of rules) {
    priority++;
    const dxfId = styles.dxf(rule.color);
    const el = newElement("conditionalFormatting", { sqref: rule.sqref }, [
      newElement(
        "cfRule",
        {
          type: "expression",
          dxfId: String(dxfId),
          priority: String(priority),
        },
        [newElement("formula", {}, [newText(rule.formula)])],
      ),
    ]);
    insertOrdered(sheet, el, WORKSHEET_ORDER);
  }
}

/** Our dropdowns in a sheet, in file order. */
export function currentDropdowns(sheet: XmlElement): Dropdown[] {
  const out: Dropdown[] = [];
  const list = childElement(sheet, "dataValidations");
  if (list === undefined) return out;
  for (const dv of ourDataValidations(list)) {
    out.push({ sqref: attr(dv, "sqref") ?? "", formula: formula1Of(dv) });
  }
  return out;
}

function formula1Of(dv: XmlElement): string {
  const f = childElement(dv, "formula1");
  return f === undefined ? "" : textOf(f);
}

function ourDataValidations(list: XmlElement): XmlElement[] {
  return elementChildren(list, "dataValidation").filter(
    (dv) => attr(dv, "type") === "list" && SOURCE.test(formula1Of(dv)),
  );
}

/** True when a user's own validation covers `cell` (A1), so the tracker does not add one there. */
export function userValidationCovers(sheet: XmlElement, cell: string): boolean {
  const list = childElement(sheet, "dataValidations");
  if (list === undefined) return false;
  return elementChildren(list, "dataValidation").some((dv) => {
    if (SOURCE.test(formula1Of(dv))) return false;
    return (attr(dv, "sqref") ?? "").split(/\s+/).some((r) => covers(r, cell));
  });
}

/** True when the A1 range `r` (single cell or `A1:B2`) contains the A1 cell `cell`. */
function covers(r: string, cell: string): boolean {
  const pos = (s: string): { col: number; row: number } | null => {
    const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(s);
    if (m === null) return null;
    let col = 0;
    for (const ch of (m[1] as string).toUpperCase())
      col = col * 26 + (ch.charCodeAt(0) - 64);
    return { col, row: Number(m[2]) };
  };
  const c = pos(cell);
  if (c === null) return false;
  const [a, b] = r.includes(":") ? r.split(":") : [r, r];
  const pa = pos(a as string);
  const pb = pos(b as string);
  if (pa === null || pb === null) return false;
  return (
    c.col >= Math.min(pa.col, pb.col) &&
    c.col <= Math.max(pa.col, pb.col) &&
    c.row >= Math.min(pa.row, pb.row) &&
    c.row <= Math.max(pa.row, pb.row)
  );
}

/**
 * Makes the sheet's the tracker dropdowns exactly `wanted`: when they differ,
 * ours are removed and `wanted` added, except where a user's own validation
 * already covers the first cell of a new dropdown (Google Sheets parity).
 */
export function setDropdowns(
  sheet: XmlElement,
  wanted: readonly Dropdown[],
): void {
  let list = childElement(sheet, "dataValidations");
  const current = currentDropdowns(sheet);
  const keep = wanted.filter(
    (d) => !userValidationCovers(sheet, firstCellOf(d)),
  );
  if (sameDropdowns(current, keep)) return;
  if (list !== undefined) {
    for (const dv of ourDataValidations(list)) removeChild(list, dv);
  }
  if (keep.length === 0 && list === undefined) return;
  if (list === undefined) {
    list = newElement("dataValidations", { count: "0" });
    insertOrdered(sheet, list, WORKSHEET_ORDER);
  }
  for (const d of keep) {
    const dv = newElement(
      "dataValidation",
      { type: "list", allowBlank: "1", showErrorMessage: "0", sqref: d.sqref },
      [newElement("formula1", {}, [newText(d.formula)])],
    );
    appendChild(list, dv);
  }
  const count = elementChildren(list, "dataValidation").length;
  if (count === 0) removeChild(sheet, list);
  else setAttr(list, "count", String(count));
}

function firstCellOf(d: Dropdown): string {
  return d.sqref.split(/[:\s]/)[0] ?? "";
}

function sameDropdowns(
  a: readonly Dropdown[],
  b: readonly Dropdown[],
): boolean {
  return (
    a.length === b.length &&
    a.every((d, i) => d.sqref === b[i]?.sqref && d.formula === b[i]?.formula)
  );
}

/** The Status column letter and the dropdown a single-status tracker has (D2 down). */
export function statusDropdown(statusCol: number): Dropdown {
  return dropdownFor(columnLetter(statusCol), STATUS_SOURCE);
}

/** The Category dropdown on Statuses column B. */
export const CATEGORY_DROPDOWN: Dropdown = {
  sqref: `B2:B${MAX_ROW}`,
  formula: CATEGORY_SOURCE,
};
