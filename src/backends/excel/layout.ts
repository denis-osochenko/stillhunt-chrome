/**
 * Our colour rules, dropdowns, filter, header style and category colours of a
 * tracker: whether they are in place and putting them there (excel LLD §4).
 */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { ruleSpecs } from "@/tracker/colors";
import { columnLetter, isOurFormula } from "@/tracker/formulas";
import type { CategoryDef, LabelDef, StatusMode } from "@/tracker/types";
import { areaOf, sqrefParts } from "./areas";
import { type Dropdown, dropdownInPlace, putDropdown } from "./dropdowns";
import { MAX_ROW } from "./ooxml/formula-tokens";
import { ensureChild } from "./ooxml/parts";
import { formatRange } from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { Workbook } from "./ooxml/workbook";
import {
  attr,
  child,
  childrenOf,
  descendants,
  localName,
  make,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./ooxml/xml";
import { excelRuleFormula, MAX_FORMULA } from "./rule-formula";

export interface Layout {
  labels: readonly LabelDef[];
  categories: readonly CategoryDef[];
  statusMode: StatusMode;
  statusColumn: number;
  width: number;
}
export interface TrackerSheets {
  main: Sheet;
  statuses: Sheet;
  categories: Sheet;
}

const HEADER_FILL = "#F1F3F4";

// Colour rules.

interface Rule {
  formula: string;
  fill: string | null;
  sqref: string;
}

function wantedRules(l: Layout): (Rule & { color: string })[] {
  if (l.width === 0) return [];
  const column = columnLetter(l.statusColumn);
  const sqref = `A1:${columnLetter(l.width - 1)}${MAX_ROW}`;
  return (
    ruleSpecs(l.labels, l.categories)
      .map((spec) => ({
        formula: excelRuleFormula(spec, column),
        // White reads back as no fill.
        fill: spec.color === "#FFFFFF" ? null : spec.color,
        color: spec.color,
        sqref,
      }))
      // Excel would not open the file with a longer one.
      .filter((rule) => rule.formula.length <= MAX_FORMULA)
  );
}

function formulaOf(rule: XmlElement): string {
  const formula = child(rule, "formula");
  return formula ? textOf(formula).replace(/^=/, "") : "";
}

const isOurRule = (rule: XmlElement) =>
  attr(rule, "type") === "expression" && isOurFormula(formulaOf(rule));

const priorityOf = (rule: XmlElement) =>
  Number(attr(rule, "priority") ?? Infinity);

const canonical = (sqref: string) =>
  sqrefParts(sqref)
    .map((part) => {
      const area = areaOf(part);
      return area ? formatRange(area) : part;
    })
    .sort()
    .join(" ");

/**
 * The user's rules in extLst, where Excel keeps the newer kinds and those that
 * look at another tab. They share one row of priorities with the plain ones.
 */
function extRules(main: Sheet): XmlElement[] {
  const ext = child(main.peek(), "extLst");
  return ext ? descendants(ext, "cfRule") : [];
}

/**
 * Ours, by meaning: another program may split or merge the elements, renumber
 * the dxf ids and the priorities.
 */
function rulesInPlace(wb: Workbook, main: Sheet, l: Layout): boolean {
  const ours: (Rule & { priority: number })[] = [];
  let firstUser = Math.min(...extRules(main).map(priorityOf));
  for (const element of childrenOf(main.peek(), "conditionalFormatting")) {
    for (const rule of childrenOf(element, "cfRule")) {
      const priority = priorityOf(rule);
      if (!isOurRule(rule)) {
        firstUser = Math.min(firstUser, priority);
        continue;
      }
      const dxf = attr(rule, "dxfId");
      ours.push({
        priority,
        formula: formulaOf(rule),
        fill: dxf === undefined ? null : wb.styles.dxfFill(Number(dxf)),
        sqref: attr(element, "sqref") ?? "",
      });
    }
  }
  ours.sort((a, b) => a.priority - b.priority);
  if ((ours.at(-1)?.priority ?? -Infinity) >= firstUser) return false;
  const wanted = wantedRules(l);
  return (
    ours.length === wanted.length &&
    wanted.every((w, i) => {
      const found = ours[i] as Rule;
      return (
        found.formula === w.formula &&
        found.fill === w.fill &&
        canonical(found.sqref) === canonical(w.sqref)
      );
    })
  );
}

/** Ours first, then the user's in their order. */
function putRules(wb: Workbook, main: Sheet, l: Layout): void {
  const root = main.root();
  const users: XmlElement[] = [];
  root.children = root.children.filter((node) => {
    if (node.kind !== "element" || localName(node) !== "conditionalFormatting")
      return true;
    node.children = node.children.filter(
      (n) => n.kind !== "element" || !isOurRule(n),
    );
    const left = childrenOf(node, "cfRule");
    users.push(...left);
    return left.length > 0;
  });
  users.push(...extRules(main));
  const wanted = wantedRules(l);
  const shift = wanted.length + 1 - Math.min(...users.map(priorityOf));
  if (shift > 0)
    for (const rule of users)
      if (attr(rule, "priority") !== undefined)
        setAttr(rule, "priority", String(priorityOf(rule) + shift));
  if (wanted.length === 0) return;

  const first = childrenOf(root, "conditionalFormatting")[0];
  let element: XmlElement;
  if (first) {
    element = make(first, "conditionalFormatting");
    root.children.splice(root.children.indexOf(first), 0, element);
  } else element = main.section("conditionalFormatting");
  setAttr(element, "sqref", (wanted[0] as Rule).sqref);
  wanted.forEach((rule, i) => {
    const el = make(element, "cfRule", {
      type: "expression",
      dxfId: String(wb.styles.addFillDxf(rule.color)),
      priority: String(i + 1),
    });
    const formula = make(element, "formula");
    setText(formula, rule.formula);
    el.children.push(formula);
    element.children.push(el);
  });
}

function dropdowns(s: TrackerSheets, l: Layout): Dropdown[] {
  return [
    {
      sheet: s.main,
      col: l.statusColumn,
      source: s.statuses,
      sourceTitle: s.statuses.title,
      on: l.statusMode === "single",
    },
    {
      sheet: s.statuses,
      col: 1,
      source: s.categories,
      sourceTitle: CATEGORIES_TITLE,
      on: true,
    },
  ];
}

/**
 * Whether the colour rules and dropdowns are as `applyLayout` leaves them.
 * Reads only. A missing filter is not looked at: a user who turns it off keeps
 * it off until something else needs a write.
 */
export function layoutInPlace(
  wb: Workbook,
  s: TrackerSheets,
  l: Layout,
): boolean {
  return rulesInPlace(wb, s.main, l) && dropdowns(s, l).every(dropdownInPlace);
}

/** Changes only what is out of place; a user's filter or table stays. A new filter is on the header; `stretchFilter` puts it over the jobs. */
export function applyLayout(wb: Workbook, s: TrackerSheets, l: Layout): void {
  if (!rulesInPlace(wb, s.main, l)) putRules(wb, s.main, l);
  for (const d of dropdowns(s, l)) if (!dropdownInPlace(d)) putDropdown(d);
  const root = s.main.peek();
  const table = child(root, "tableParts");
  if (
    l.width > 0 &&
    !child(root, "autoFilter") &&
    !(table && childrenOf(table).length > 0)
  )
    setAttr(
      s.main.section("autoFilter"),
      "ref",
      `A1:${columnLetter(l.width - 1)}1`,
    );
}

function freezeHeader(sheet: Sheet): void {
  const views = sheet.section("sheetViews");
  let view = childrenOf(views, "sheetView")[0];
  if (!view) {
    view = make(views, "sheetView", { workbookViewId: "0" });
    views.children.push(view);
  }
  const pane = ensureChild(view, "pane", ["pane", "selection"]);
  if (Number(attr(pane, "ySplit") ?? 0) > 0) return;
  const xSplit = Number(attr(pane, "xSplit") ?? 0);
  setAttr(pane, "ySplit", "1");
  setAttr(pane, "topLeftCell", `${columnLetter(xSplit)}2`);
  setAttr(pane, "activePane", xSplit ? "bottomRight" : "bottomLeft");
  setAttr(pane, "state", "frozen");
}

/** Columns `from` up to, not with, `to` (0-based) of row 1; freezes row 1. */
export function styleHeader(sheet: Sheet, from: number, to: number): void {
  for (let col = from; col < to; col++)
    sheet.setStyle(1, col, {
      bold: true,
      fill: HEADER_FILL,
      borderBottom: true,
    });
  freezeHeader(sheet);
}

/** Fills column B from row 2, in the categories' order; no colour, no change. */
export function paintCategories(
  sheet: Sheet,
  categories: readonly CategoryDef[],
): void {
  categories.forEach(({ color }, i) => {
    if (color !== null) sheet.setStyle(i + 2, 1, { fill: color });
  });
}
