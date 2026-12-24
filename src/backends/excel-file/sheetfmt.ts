/**
 * Worksheet-level formatting of the tracker tabs (HLD §6.1): the frozen bold
 * header, the filter, the dropdowns and the category colour rules. Only what
 * the extension itself wrote is rewritten — user conditional formats, data
 * validations and styles stay exactly as they are.
 */
import type { RuleSpec } from "@/tracker/colors";
import { columnLetter, isOurFormula, ruleFormula } from "@/tracker/formulas";
import { dxfFillId, headerXfIndex } from "./styles";
import {
  insertInOrder,
  markDirty,
  sheetRoot,
  WORKSHEET_ORDER,
  type XlSheet,
  type Xlsx,
} from "./xlsx";
import {
  attr,
  childrenNamed,
  element,
  find,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

/** The last row of a worksheet; dropdown and colour-rule ranges reach it. */
export const LAST_ROW = 1048576;

/** A sheet title as a formula reference: always quoted, `'` doubled. */
export function quoteTitle(title: string): string {
  return `'${title.replaceAll("'", "''")}'`;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The first data row of an our-list-validation on `sourceTitle`, or null when
 * the rule is not ours: a list whose source is column A of that tab. Excel
 * writes the title unquoted when it needs no quotes, so both spellings count.
 */
function ourValidationRow(dv: XmlElement, sourceTitle: string): number | null {
  if (attr(dv, "type") !== "list") return null;
  const f1 = childrenNamed(dv, "formula1")[0];
  if (f1 === undefined) return null;
  const quoted = escapeRe(quoteTitle(sourceTitle));
  const plain = /^[A-Za-z_][\w.]*$/.test(sourceTitle)
    ? `|${escapeRe(sourceTitle)}`
    : "";
  const re = new RegExp(
    `^(?:${quoted}${plain})!\\$A\\$(\\d+):\\$A\\$${LAST_ROW}$`,
  );
  const m = re.exec(textOf(f1));
  return m === null ? null : Number(m[1]);
}

/** Freeze the top row of a sheet, replacing any pane the sheet has. */
export function freezeTopRow(x: Xlsx, sheet: XlSheet): void {
  const root = sheetRoot(x, sheet);
  let views = childrenNamed(root, "sheetViews")[0];
  if (views === undefined) {
    views = element("sheetViews");
    insertInOrder(root, views, WORKSHEET_ORDER);
  }
  let view = childrenNamed(views, "sheetView")[0];
  if (view === undefined) {
    view = element("sheetView");
    setAttr(view, "workbookViewId", "0");
    views.children.push(view);
  }
  view.children = view.children.filter(
    (c) => !(c.kind === "element" && c.name === "pane"),
  );
  const pane = element("pane");
  setAttr(pane, "ySplit", "1");
  setAttr(pane, "topLeftCell", "A2");
  setAttr(pane, "activePane", "bottomLeft");
  setAttr(pane, "state", "frozen");
  view.children.unshift(pane);
  markDirty(x, sheet.path);
}

/** The filter over the header row, over `width` columns. */
export function setAutoFilter(x: Xlsx, sheet: XlSheet, width: number): void {
  const root = sheetRoot(x, sheet);
  let filter = childrenNamed(root, "autoFilter")[0];
  if (filter === undefined) {
    filter = element("autoFilter");
    insertInOrder(root, filter, WORKSHEET_ORDER);
  }
  setAttr(filter, "ref", `A1:${columnLetter(Math.max(width, 1) - 1)}1`);
  markDirty(x, sheet.path);
}

/**
 * The dropdown on column `col` (from row 2) listing column A of `sourceTitle`,
 * or its removal when `on` is false. Only our own dropdowns are touched; a
 * sheet without one is left alone when `on` is false.
 */
export function setListDropdown(
  x: Xlsx,
  sheet: XlSheet,
  col: number,
  on: boolean,
  sourceTitle: string,
): void {
  const root = sheetRoot(x, sheet);
  const list = childrenNamed(root, "dataValidations")[0];
  const all = list === undefined ? [] : childrenNamed(list, "dataValidation");
  const ours = all.filter((dv) => ourValidationRow(dv, sourceTitle) !== null);
  if (!on && (list === undefined || ours.length === 0)) return;
  const target = list ?? element("dataValidations");
  if (on && list === undefined) insertInOrder(root, target, WORKSHEET_ORDER);
  for (const dv of ours) target.children.splice(target.children.indexOf(dv), 1);
  if (on) {
    const dv = element("dataValidation");
    setAttr(dv, "type", "list");
    setAttr(dv, "allowBlank", "1");
    setAttr(
      dv,
      "sqref",
      `${columnLetter(col)}2:${columnLetter(col)}${LAST_ROW}`,
    );
    const f1 = element("formula1");
    setText(f1, `${quoteTitle(sourceTitle)}!$A$2:$A$${LAST_ROW}`);
    dv.children.push(f1);
    target.children.push(dv);
  }
  setAttr(
    target,
    "count",
    String(childrenNamed(target, "dataValidation").length),
  );
  markDirty(x, sheet.path);
}

/**
 * The colour rules of the tracker: one expression rule per spec, over the
 * header-row width down to the last row, filling with the category colour.
 * Our previous rules (the formula carries the marker) are replaced; user
 * blocks stay, and ours keep going after every existing priority.
 */
export function rewriteColorRules(
  x: Xlsx,
  sheet: XlSheet,
  statusCol: number,
  width: number,
  specs: RuleSpec[],
): void {
  const root = sheetRoot(x, sheet);
  for (const block of childrenNamed(root, "conditionalFormatting")) {
    const rules = childrenNamed(block, "cfRule");
    const kept = rules.filter((rule) => {
      const f = childrenNamed(rule, "formula")[0];
      return f === undefined || !isOurFormula(textOf(f));
    });
    if (kept.length === rules.length) continue;
    block.children = block.children.filter(
      (c) =>
        !(c.kind === "element" && c.name === "cfRule" && !kept.includes(c)),
    );
    if (kept.length === 0)
      root.children.splice(root.children.indexOf(block), 1);
  }
  let priority = 0;
  for (const block of childrenNamed(root, "conditionalFormatting"))
    for (const rule of childrenNamed(block, "cfRule"))
      priority = Math.max(priority, Number(attr(rule, "priority") ?? "0") || 0);
  const col = columnLetter(statusCol);
  const range = `A1:${columnLetter(Math.max(width, 1) - 1)}${LAST_ROW}`;
  for (const spec of specs) {
    const block = element("conditionalFormatting");
    setAttr(block, "sqref", range);
    const rule = element("cfRule");
    setAttr(rule, "type", "expression");
    setAttr(rule, "dxfId", String(dxfFillId(x, spec.color)));
    setAttr(rule, "priority", String(++priority));
    const f = element("formula");
    setText(f, ruleFormula(spec, col));
    rule.children.push(f);
    block.children.push(rule);
    insertInOrder(root, block, WORKSHEET_ORDER);
  }
  markDirty(x, sheet.path);
}

/**
 * The header row of a tab: the bold grey style with a bottom border on every
 * header cell (row 1), and the row frozen (HLD §6.1).
 */
export function styleHeaderRow(x: Xlsx, sheet: XlSheet, width: number): void {
  const root = sheetRoot(x, sheet);
  const header = headerXfIndex(x);
  const data = childrenNamed(root, "sheetData")[0];
  if (data !== undefined) {
    for (const row of childrenNamed(data, "row")) {
      if (Number(attr(row, "r") ?? "0") !== 1) continue;
      for (let col = 0; col < width; col++) {
        const ref = `${columnLetter(col)}1`;
        const cell = childrenNamed(row, "c").find((c) => attr(c, "r") === ref);
        if (cell !== undefined) setAttr(cell, "s", String(header));
      }
    }
  }
  freezeTopRow(x, sheet);
  markDirty(x, sheet.path);
}

/** The pane state of a sheet's first view: "frozen" when row 1 is frozen. */
export function isRowFrozen(x: Xlsx, sheet: XlSheet): boolean {
  const pane = find(sheetRoot(x, sheet), "pane");
  return pane !== null && attr(pane, "state") === "frozen";
}
