/**
 * Our colour rules, dropdowns, filter, header style and category colours of a
 * tracker: whether they are in place and putting them there (excel LLD §4).
 */
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { ruleSpecs } from "@/tracker/colors";
import { columnLetter, isOurFormula } from "@/tracker/formulas";
import type { CategoryDef, LabelDef, StatusMode } from "@/tracker/types";
import { MAX_ROW } from "./ooxml/formula-tokens";
import { ensureChild } from "./ooxml/parts";
import { type CellRange, formatRange, parseRange } from "./ooxml/refs";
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

const sqrefParts = (el: XmlElement | string): string[] =>
  (typeof el === "string" ? el : (attr(el, "sqref") ?? ""))
    .split(/\s+/)
    .filter(Boolean);

/** Also whole columns ("D:D") and rows ("2:3"), which `parseRange` leaves out. */
function areaOf(ref: string): CellRange | null {
  const columns = /^\$?([A-Z]+):\$?([A-Z]+)$/i.exec(ref);
  if (columns) return parseRange(`${columns[1]}1:${columns[2]}${MAX_ROW}`);
  const rows = /^\$?(\d+):\$?(\d+)$/.exec(ref);
  if (rows) return parseRange(`A${rows[1]}:XFD${rows[2]}`);
  return parseRange(ref);
}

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
 * Ours, by meaning: another program may split or merge the elements, renumber
 * the dxf ids and the priorities.
 */
function rulesInPlace(wb: Workbook, main: Sheet, l: Layout): boolean {
  const ours: (Rule & { priority: number })[] = [];
  let firstUser = Infinity;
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

// Dropdowns. Each is about one column; rows are intervals [top, bottom].

type Rows = [number, number][];

function union(rows: Rows): Rows {
  const out: Rows = [];
  for (const [top, bottom] of [...rows].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && top <= last[1] + 1) last[1] = Math.max(last[1], bottom);
    else out.push([top, bottom]);
  }
  return out;
}

/** The data rows of column `col` that `refs` cover. */
function rowsIn(refs: string[], col: number): Rows {
  return union(
    refs.flatMap((ref): Rows => {
      const area = areaOf(ref);
      if (!area || area.left > col || area.right < col || area.bottom < 2)
        return [];
      return [[Math.max(2, area.top), area.bottom]];
    }),
  );
}

function without(taken: Rows): Rows {
  const out: Rows = [];
  let next = 2;
  for (const [top, bottom] of taken) {
    if (top > next) out.push([next, top - 1]);
    next = bottom + 1;
  }
  if (next <= MAX_ROW) out.push([next, MAX_ROW]);
  return out;
}

interface Dropdown {
  sheet: Sheet;
  col: number;
  /** The tab whose column A is suggested. */
  source: Sheet;
  sourceTitle: string;
  on: boolean;
}

/** The first and last row of a source in column A of `title`, or null. */
function sourceRows(validation: XmlElement, title: string) {
  const formula = child(validation, "formula1");
  const m = /^=?'?(.+?)'?!\$?A(?:\$?(\d+))?:\$?A(?:\$?(\d+))?$/i.exec(
    formula ? textOf(formula) : "",
  );
  return m && m[1]?.toLowerCase() === title.toLowerCase()
    ? { from: Number(m[2]), to: Number(m[3]) }
    : null;
}

const isOn = (el: XmlElement, name: string) =>
  ["1", "true"].includes(attr(el, name) ?? "");

function lastRow(sheet: Sheet): number {
  const rows = sheet.values();
  let last = rows.length;
  while (last > 2 && String(rows[last - 1]?.[0] ?? "").trim() === "") last--;
  return Math.max(2, last);
}

/**
 * The rows our dropdown should cover, and what is there. A dropdown is ours
 * when its source is that column; every other one is the user's and is never
 * covered.
 */
function dropdownState(d: Dropdown) {
  const root = d.sheet.peek();
  const list = child(root, "dataValidations");
  const title = d.sourceTitle;
  const ours: XmlElement[] = [];
  const users: string[] = [];
  for (const el of list ? childrenOf(list, "dataValidation") : []) {
    if (!sourceRows(el, title)) users.push(...sqrefParts(el));
    else if (rowsIn(sqrefParts(el), d.col).length > 0) ours.push(el);
  }
  // Newer kinds live in extLst, with the range as text.
  const ext = child(root, "extLst");
  for (const el of ext ? descendants(ext, "dataValidation") : []) {
    const sqref = child(el, "sqref");
    if (sqref) users.push(...sqrefParts(textOf(sqref)));
  }
  const taken = rowsIn(users, d.col);
  // The user's own dropdown holds the column: ours is neither added nor changed.
  const theirs = d.on && taken[0]?.[0] === 2;
  return { ours, theirs, wanted: d.on ? without(taken) : [] };
}

const sourceFormula = (d: Dropdown) => {
  const { title } = d.source;
  const name = /^[A-Za-z_]\w*$/.test(title)
    ? title
    : `'${title.replace(/'/g, "''")}'`;
  return `${name}!$A$2:$A$${lastRow(d.source)}`;
};

function dropdownInPlace(d: Dropdown): boolean {
  const { ours, theirs, wanted } = dropdownState(d);
  if (theirs) return true;
  const covered = rowsIn(ours.flatMap(sqrefParts), d.col);
  if (String(covered) !== String(wanted)) return false;
  if (ours.length === 0) return true;
  const to = lastRow(d.source);
  return ours.every((el) => {
    const source = sourceRows(el, d.sourceTitle);
    return (
      source?.from === 2 &&
      source.to === to &&
      attr(el, "type") === "list" &&
      !isOn(el, "showErrorMessage") &&
      !isOn(el, "showDropDown")
    );
  });
}

function putDropdown(d: Dropdown): void {
  const { ours, wanted } = dropdownState(d);
  const list = d.sheet.section("dataValidations");
  const column = columnLetter(d.col);
  for (const el of ours) {
    const kept = sqrefParts(el).flatMap((ref) => {
      const area = areaOf(ref);
      if (!area || area.left > d.col || area.right < d.col) return [ref];
      const rest: string[] = [];
      if (area.left < d.col)
        rest.push(formatRange({ ...area, right: d.col - 1 }));
      if (area.right > d.col)
        rest.push(formatRange({ ...area, left: d.col + 1 }));
      return rest;
    });
    if (kept.length > 0) setAttr(el, "sqref", kept.join(" "));
    else list.children.splice(list.children.indexOf(el), 1);
  }
  if (wanted.length > 0) {
    const el = make(list, "dataValidation", {
      type: "list",
      allowBlank: "1",
      sqref: wanted
        .map(([top, bottom]) =>
          top === bottom
            ? `${column}${top}`
            : `${column}${top}:${column}${bottom}`,
        )
        .join(" "),
    });
    const formula = make(list, "formula1");
    setText(formula, sourceFormula(d));
    el.children.push(formula);
    list.children.push(el);
  }
  const count = childrenOf(list, "dataValidation").length;
  if (count > 0) setAttr(list, "count", String(count));
  else {
    // Excel does not open an empty list.
    const root = d.sheet.root();
    root.children.splice(root.children.indexOf(list), 1);
  }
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
 * Reads only. The filter is not looked at: a user who turns it off keeps it
 * off until something else needs a write.
 */
export function layoutInPlace(
  wb: Workbook,
  s: TrackerSheets,
  l: Layout,
): boolean {
  return rulesInPlace(wb, s.main, l) && dropdowns(s, l).every(dropdownInPlace);
}

/** Changes only what is out of place; a user's filter or table stays. */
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
