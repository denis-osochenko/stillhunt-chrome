// Colour rules and dropdowns of a tab. Excel stores a dropdown whose source is on another tab in the
// sheet's extension list, other programs store it as a plain one: both forms are read and changed alike.
import { areaName, parseSqref, sqrefName, type Area } from "./a1";
import type { Sheet } from "./sheet";
import type { Workbook } from "./workbook";
import {
  attr,
  child,
  childrenOf,
  descendants,
  make,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";
import {
  ensureChild,
  insertInOrder,
  removeChild,
  WORKSHEET_ORDER,
} from "./xml-order";

export interface ColorRule {
  /** Without the leading "=". */
  formula: string;
  /** "#RRGGBB" */
  color: string;
}

/** An area list that may be unreadable ("#REF!"): then it covers nothing. */
function areasOf(sqref: string): Area[] {
  try {
    return parseSqref(sqref);
  } catch {
    return [];
  }
}

/**
 * Makes the rules `mine` accepts equal to `wanted`, before every other rule
 * and over `area`. False, and nothing written, when they already are.
 */
export function syncColorRules(
  book: Workbook,
  sheet: Sheet,
  area: Area,
  wanted: readonly ColorRule[],
  mine: (formula: string) => boolean,
): boolean {
  const root = sheet.root;
  const formulaOf = (rule: XmlElement): string => {
    const f = child(rule, "formula");
    return f ? textOf(f).trim() : "";
  };
  const priority = (rule: XmlElement): number =>
    Number(attr(rule, "priority") ?? "0");
  const ours = childrenOf(root, "conditionalFormatting")
    .flatMap((owner) =>
      childrenOf(owner, "cfRule").map((rule) => ({ owner, rule })),
    )
    .filter(({ rule }) => mine(formulaOf(rule)))
    .sort((a, b) => priority(a.rule) - priority(b.rule));
  const mineSet = new Set(ours.map((o) => o.rule));
  const others = descendants(root, "cfRule").filter(
    (r) => !mineSet.has(r) && attr(r, "priority") !== undefined,
  );
  const first = Math.min(Infinity, ...others.map(priority));

  const right =
    ours.length === wanted.length &&
    wanted.every((w, i) => {
      const { owner, rule } = ours[i] as (typeof ours)[number];
      return (
        formulaOf(rule) === w.formula &&
        sqrefName(areasOf(attr(owner, "sqref") ?? "")) === areaName(area) &&
        book.styles.ruleFillOf(Number(attr(rule, "dxfId") ?? "-1")) ===
          w.color &&
        priority(rule) < first
      );
    });
  if (right) return false;

  for (const { owner, rule } of ours) {
    removeChild(owner, rule);
    if (childrenOf(owner, "cfRule").length === 0) removeChild(root, owner);
  }
  const shift = Math.max(0, wanted.length + 1 - first);
  if (shift > 0)
    for (const r of others) setAttr(r, "priority", String(priority(r) + shift));
  if (wanted.length > 0)
    insertInOrder(
      root,
      make(
        root,
        "conditionalFormatting",
        { sqref: areaName(area) },
        wanted.map((w, i) =>
          make(
            root,
            "cfRule",
            {
              type: "expression",
              dxfId: String(book.styles.ruleFill(w.color)),
              priority: String(i + 1),
            },
            [make(root, "formula", {}, [{ text: w.formula }])],
          ),
        ),
      ),
      WORKSHEET_ORDER,
    );
  sheet.touch();
  return true;
}

export interface Dropdown {
  areas: Area[];
  /** The formula that lists the choices. */
  source: string;
  setSource(formula: string): void;
  /** No areas: the dropdown goes. */
  setAreas(areas: readonly Area[]): void;
}

/** Every validation of a tab, in both forms. */
function validations(sheet: Sheet): {
  el: XmlElement;
  list: XmlElement;
  sqref: string;
  setSqref: (v: string) => void;
}[] {
  const root = sheet.root;
  const ext = child(root, "extLst");
  return [
    ...childrenOf(root, "dataValidations"),
    ...(ext ? descendants(ext, "dataValidations") : []),
  ].flatMap((list) =>
    childrenOf(list, "dataValidation").map((el) => {
      const at = child(el, "sqref");
      return {
        el,
        list,
        sqref: at ? textOf(at) : (attr(el, "sqref") ?? ""),
        setSqref: (v: string) =>
          at ? setText(at, v) : setAttr(el, "sqref", v),
      };
    }),
  );
}

/** Takes out what became empty: Excel calls an empty list damage. */
function dropValidation(
  root: XmlElement,
  list: XmlElement,
  el: XmlElement,
): void {
  removeChild(list, el);
  const left = childrenOf(list, "dataValidation").length;
  setAttr(list, "count", String(left));
  if (left > 0) return;
  removeChild(root, list);
  const extLst = child(root, "extLst");
  if (!extLst) return;
  for (const ext of childrenOf(extLst, "ext"))
    if (ext.children.includes(list)) removeChild(extLst, ext);
  if (childrenOf(extLst, "ext").length === 0) removeChild(root, extLst);
}

/** The dropdowns of a tab. */
export function dropdowns(sheet: Sheet): Dropdown[] {
  return validations(sheet).flatMap(({ el, list, sqref, setSqref }) => {
    const formula = child(el, "formula1");
    if (attr(el, "type") !== "list" || !formula) return [];
    const text = child(formula, "f") ?? formula;
    return [
      {
        areas: areasOf(sqref),
        source: textOf(text).trim(),
        setSource(v: string) {
          setText(text, v);
          sheet.touch();
        },
        setAreas(areas: readonly Area[]) {
          if (areas.length > 0) setSqref(sqrefName(areas));
          else dropValidation(sheet.root, list, el);
          sheet.touch();
        },
      },
    ];
  });
}

/** Whether a cell has a dropdown or any other check of its input. */
export const isValidated = (sheet: Sheet, row: number, col: number): boolean =>
  validations(sheet).some(({ sqref }) =>
    areasOf(sqref).some(
      (a) => a.r1 <= row && row <= a.r2 && a.c1 <= col && col <= a.c2,
    ),
  );

/** A dropdown that also lets other text in. */
export function addDropdown(sheet: Sheet, area: Area, source: string): void {
  const list = ensureChild(sheet.root, "dataValidations", WORKSHEET_ORDER);
  list.children.push(
    make(
      list,
      "dataValidation",
      { type: "list", allowBlank: "1", sqref: areaName(area) },
      [make(list, "formula1", {}, [{ text: source }])],
    ),
  );
  setAttr(list, "count", String(childrenOf(list, "dataValidation").length));
  sheet.touch();
}
