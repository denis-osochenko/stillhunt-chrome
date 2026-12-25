/**
 * Our colour rules and dropdowns on the tabs of a tracker workbook (excel HLD
 * §4). Ours are told apart by their formula, so a user's rule or dropdown is
 * never changed.
 */
import type { RuleSpec } from "@/tracker/colors";
import {
  compactRuleFormula,
  columnLetter,
  isOurFormula,
} from "@/tracker/formulas";
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { STATUSES_TITLE } from "@/tracker/tabs";
import type { CategoryDef, StatusMode } from "@/tracker/types";
import {
  attr,
  child,
  childrenOf,
  descendants,
  escapeXml,
  isElement,
  localName,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./container/xml";
import { colLetters, MAX_ROW, parseRanges, type Range } from "./refs/a1";
import { sqrefText } from "./refs/plan";
import type { Workbook } from "./book/workbook";
import type { Sheet } from "./book/sheet";

/** First data row (1-based) of every tab; row 1 is the header. */
const FIRST_DATA_ROW = 2;
/** Last row of a dropdown source: the list is read to row 1000. */
const LIST_END = 1000;
/** Column (0-based) of the Status column on the Tracker tab: D. */
export const STATUS_COLUMN = 3;
/** Column (0-based) of the Category column on Statuses: B. */
const CATEGORY_COLUMN = 1;
const STATUS_SOURCE = `${STATUSES_TITLE}!$A$${FIRST_DATA_ROW}:$A$${LIST_END}`;
const CATEGORY_SOURCE = `${CATEGORIES_TITLE}!$A$${FIRST_DATA_ROW}:$A$${LIST_END}`;

/** The formula of a rule (its `formula` child), as text. */
function formulaOf(rule: XmlElement): string {
  const f = child(rule, "formula");
  return f ? textOf(f) : "";
}

/** The cfRule elements of the Tracker tab's conditional formats. */
function formatRules(sheet: Sheet): XmlElement[] {
  return childrenOf(sheet.root, "conditionalFormatting").flatMap((cf) =>
    childrenOf(cf, "cfRule"),
  );
}

/** Removes our rules; an element left without rules goes. */
function dropOurRules(sheet: Sheet): void {
  for (const cf of childrenOf(sheet.root, "conditionalFormatting")) {
    const ours = childrenOf(cf, "cfRule").filter((r) =>
      isOurFormula(formulaOf(r)),
    );
    if (ours.length === 0) continue;
    cf.children = cf.children.filter(
      (n) => !(isElement(n) && ours.includes(n)),
    );
    if (childrenOf(cf, "cfRule").length === 0) sheet.dropChild(cf);
    sheet.touch();
  }
}

/** The highest rule priority of the tab, extension rules included (0 when none). */
function topPriority(sheet: Sheet): number {
  let top = 0;
  for (const r of descendants(sheet.root, "cfRule")) {
    const p = Number(attr(r, "priority"));
    if (Number.isInteger(p) && p > top) top = p;
  }
  return top;
}

/**
 * Replaces our colour rules on the Tracker tab with one per spec, over the
 * columns up to `width` and all rows. The new rules take the priorities above
 * every rule that is left, so a user's rules keep theirs.
 */
export function replaceRules(
  book: Workbook,
  statusCol: number,
  width: number,
  specs: readonly RuleSpec[],
): void {
  const sheet = book.main();
  dropOurRules(sheet);
  if (specs.length === 0) return;
  const top = topPriority(sheet);
  const col = columnLetter(statusCol);
  const rules = specs.map((spec, i) =>
    sheet.el(
      "cfRule",
      {
        type: "expression",
        dxfId: String(book.styles.dxf(spec.color)),
        priority: String(top + 1 + i),
      },
      [sheet.el("formula", {}, [escapeXml(compactRuleFormula(spec, col))])],
    ),
  );
  const last = colLetters(Math.max(width, 1) - 1);
  sheet.insertChild(
    sheet.el("conditionalFormatting", { sqref: `A1:${last}${MAX_ROW}` }, rules),
  );
  sheet.touch();
}

/** The formulas of our colour rules on the Tracker tab, in file order. */
export function ourRules(book: Workbook): string[] {
  return formatRules(book.main())
    .map(formulaOf)
    .filter((f) => isOurFormula(f));
}

/**
 * A list validation of the tab, wherever Excel keeps it: a `dataValidation` of
 * `dataValidations`, or an `x14` one in a group of `extLst` (excel HLD §4). Excel
 * writes the x14 form for a list that reads another tab; the sqref and the list
 * text are read from both forms.
 */
interface Dv {
  el: XmlElement;
  sqref: string;
  /** The element whose text is the list's source. */
  source: XmlElement | undefined;
  /** An x14 validation: its group, the ext that holds the group and the extLst. */
  x14?: { group: XmlElement; ext: XmlElement; extLst: XmlElement };
}

/** Every list validation of the tab, the plain ones first. */
function allValidations(sheet: Sheet): Dv[] {
  const plain = validations(sheet).map((el): Dv => ({
    el,
    sqref: attr(el, "sqref") ?? "",
    source: child(el, "formula1"),
  }));
  return [...plain, ...x14Validations(sheet)];
}

function x14Validations(sheet: Sheet): Dv[] {
  const extLst = sheet.child("extLst");
  if (!extLst) return [];
  const out: Dv[] = [];
  for (const ext of childrenOf(extLst, "ext")) {
    for (const group of descendants(ext, "dataValidations")) {
      for (const el of childrenOf(group, "dataValidation")) {
        const f = child(el, "formula1");
        out.push({
          el,
          sqref: textOf(child(el, "sqref") ?? el),
          source: f ? child(f, "f") : undefined,
          x14: { group, ext, extLst },
        });
      }
    }
  }
  return out;
}

/** The first row of our list on `tab` (`Tab!$A$n:$A`, open or numbered end), or undefined when the validation is not ours. */
function ourStartRow(dv: Dv, tab: string): number | undefined {
  if (attr(dv.el, "type") !== "list" || !dv.source) return undefined;
  const m = /^'?([^'!]+)'?!\$A\$(\d+):\$A(?:\$\d+)?$/.exec(textOf(dv.source));
  if (!m || (m[1] ?? "").toLowerCase() !== tab.toLowerCase()) return undefined;
  return Number(m[2]);
}

/** Whether a sqref covers the cell (1-based row, 0-based column). */
function covers(sqref: string, row1: number, col0: number): boolean {
  return parseRanges(sqref).some(
    (r) =>
      r.from.row <= row1 &&
      row1 <= r.to.row &&
      r.from.col <= col0 &&
      col0 <= r.to.col,
  );
}

function validations(sheet: Sheet): XmlElement[] {
  const dvs = sheet.child("dataValidations");
  return dvs ? childrenOf(dvs, "dataValidation") : [];
}

/** Adds a list validation over `sqref` reading `source`, in the tab's data validations. */
function addValidation(sheet: Sheet, sqref: string, source: string): void {
  const dvs = sheet.ensureChild("dataValidations");
  dvs.children.push(
    sheet.el(
      "dataValidation",
      { type: "list", allowBlank: "1", showErrorMessage: "0", sqref },
      [sheet.el("formula1", {}, [escapeXml(source)])],
    ),
  );
  setAttr(dvs, "count", String(childrenOf(dvs, "dataValidation").length));
  sheet.touch();
}

/**
 * Removes the validations given, from whichever place holds them. An emptied
 * container goes: first the plain dataValidations or the x14 group (whose count
 * follows the rest), then its ext, then the extLst (excel HLD §4).
 */
function dropValidations(sheet: Sheet, drop: Dv[]): void {
  if (drop.length === 0) return;
  const gone = new Set(drop.map((d) => d.el));
  const removeGone = (parent: XmlElement) => {
    parent.children = parent.children.filter(
      (n) => !(isElement(n) && gone.has(n)),
    );
  };
  const plain = sheet.child("dataValidations");
  if (drop.some((d) => !d.x14) && plain) {
    removeGone(plain);
    const left = childrenOf(plain, "dataValidation").length;
    if (left === 0) sheet.dropChild(plain);
    else setAttr(plain, "count", String(left));
  }
  const x14 = drop.filter((d) => d.x14);
  for (const group of new Set(x14.map((d) => d.x14?.group))) {
    if (!group) continue;
    removeGone(group);
    const left = childrenOf(group, "dataValidation").length;
    if (left > 0) {
      setAttr(group, "count", String(left));
      continue;
    }
    const owner = x14.find((d) => d.x14?.group === group)?.x14;
    if (!owner) continue;
    owner.ext.children = owner.ext.children.filter((n) => n !== group);
    if (!owner.ext.children.some(isElement)) {
      owner.extLst.children = owner.extLst.children.filter(
        (n) => n !== owner.ext,
      );
    }
    if (!owner.extLst.children.some(isElement)) sheet.dropChild(owner.extLst);
  }
  sheet.touch();
}

/** Points our validation at `source`, when its list does not already read it. */
function rewriteSource(sheet: Sheet, dv: Dv, source: string): void {
  if (dv.source) setText(dv.source, source);
  else dv.el.children.push(sheet.el("formula1", {}, [escapeXml(source)]));
  sheet.touch();
}

/**
 * The Status column with the ranges of a sqref cut around it: a range over
 * the column alone goes, one over several columns keeps its left and right
 * parts, and ranges that do not touch the column stay as they are.
 */
function withoutColumn(areas: readonly Range[], col: number): Range[] {
  return areas.flatMap((r) => {
    if (col < r.from.col || col > r.to.col) return [r];
    const out: Range[] = [];
    if (r.from.col < col)
      out.push({ from: r.from, to: { row: r.to.row, col: col - 1 } });
    if (r.to.col > col)
      out.push({ from: { row: r.from.row, col: col + 1 }, to: r.to });
    return out;
  });
}

/**
 * History mode (excel HLD §4): the Status column loses our list and nothing
 * else. Excel joins identical validations of several columns, so each one is
 * cut to the ranges that are left; a list left on no range goes. A validation
 * that does not touch the Status column is not changed.
 */
function dropStatusList(sheet: Sheet, all: Dv[], col: number): void {
  const drop: Dv[] = [];
  for (const dv of all) {
    if (ourStartRow(dv, STATUSES_TITLE) === undefined) continue;
    const areas = parseRanges(dv.sqref);
    if (!areas.some((r) => r.from.col <= col && col <= r.to.col)) continue;
    const left = withoutColumn(areas, col);
    if (left.length === 0) {
      drop.push(dv);
      continue;
    }
    const text = sqrefText(left);
    if (!dv.x14) setAttr(dv.el, "sqref", text);
    else {
      const sq = child(dv.el, "sqref");
      if (sq) setText(sq, text);
    }
    sheet.touch();
  }
  dropValidations(sheet, drop);
}

/**
 * The Status dropdown of the Tracker tab (excel HLD §4). Single mode adds it
 * when no validation covers the first data cell, and repairs ours when it
 * starts below row 2. History mode takes the Status column out of ours. A
 * user's validation is never changed.
 */
export function syncStatusDropdown(
  book: Workbook,
  statusCol: number,
  mode: StatusMode,
): void {
  const sheet = book.main();
  const all = allValidations(sheet);
  if (mode === "history") {
    dropStatusList(sheet, all, statusCol);
    return;
  }
  const covering = all.find((dv) =>
    covers(dv.sqref, FIRST_DATA_ROW, statusCol),
  );
  if (!covering) {
    const col = columnLetter(statusCol);
    addValidation(
      sheet,
      `${col}${FIRST_DATA_ROW}:${col}${MAX_ROW}`,
      STATUS_SOURCE,
    );
    return;
  }
  const start = ourStartRow(covering, STATUSES_TITLE);
  if (start !== undefined && start !== FIRST_DATA_ROW)
    rewriteSource(sheet, covering, STATUS_SOURCE);
}

/**
 * The Category dropdown on Statuses column B (from row 2). It is added only
 * with `add`; ours is always repaired when it starts below row 2.
 */
export function syncCategoryDropdown(book: Workbook, add: boolean): void {
  const sheet = book.tab(STATUSES_TITLE);
  if (!sheet) return;
  const covering = allValidations(sheet).find((dv) =>
    covers(dv.sqref, FIRST_DATA_ROW, CATEGORY_COLUMN),
  );
  if (!covering) {
    if (add)
      addValidation(sheet, `B${FIRST_DATA_ROW}:B${MAX_ROW}`, CATEGORY_SOURCE);
    return;
  }
  const start = ourStartRow(covering, CATEGORIES_TITLE);
  if (start !== undefined && start !== FIRST_DATA_ROW)
    rewriteSource(sheet, covering, CATEGORY_SOURCE);
}

/** Sets the style of one cell, creating the cell (empty) when it is missing. */
function setStyle(
  sheet: Sheet,
  row0: number,
  col0: number,
  style: number,
): void {
  const cell = sheet.cell(row0, col0);
  if (cell === undefined) {
    sheet.set(row0, col0, null, style);
    return;
  }
  setAttr(cell, "s", String(style));
  sheet.touch();
}

/** Header style over the first `width` cells of row 1, and the first row frozen. */
export function styleHeader(book: Workbook, sheet: Sheet, width: number): void {
  const style = book.styles.header();
  for (let c = 0; c < width; c++) setStyle(sheet, 0, c, style);
  const views = sheet.ensureChild("sheetViews");
  let view = childrenOf(views, "sheetView")[0];
  if (!view) {
    view = sheet.el("sheetView", { workbookViewId: "0" });
    views.children.push(view);
  }
  view.children = view.children.filter(
    (n) => !(isElement(n) && localName(n.name) === "pane"),
  );
  view.children.unshift(
    sheet.el("pane", {
      ySplit: "1",
      topLeftCell: "A2",
      activePane: "bottomLeft",
      state: "frozen",
    }),
  );
  sheet.touch();
}

/** Fills column B of a Categories tab from row 2 with each category's colour; text is never written. */
export function paintCategories(
  book: Workbook,
  sheet: Sheet,
  categories: readonly CategoryDef[],
): void {
  categories.forEach((cat, i) => {
    if (cat.color === null) return;
    const row0 = i + 1;
    const style = book.styles.withFill(
      sheet.styleAt(row0, CATEGORY_COLUMN),
      cat.color,
    );
    setStyle(sheet, row0, CATEGORY_COLUMN, style);
  });
}
