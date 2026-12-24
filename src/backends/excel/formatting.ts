/** The tracker's look: header, filter, widths, dropdowns and colour rules (excel LLD §4.4). */
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { fileRuleFormula, isOurFormula } from "@/tracker/formulas";
import type { TrackerSchema } from "@/tracker/types";
import { columnIndex, columnName, MAX_ROW } from "@/xlsx/cells";
import { WORKSHEET_ORDER, type Worksheet } from "@/xlsx/sheet";
import type { SheetRef, Workbook } from "@/xlsx/workbook";
import {
  attr,
  child,
  createElement,
  elements,
  ensureChild,
  insertInOrder,
  removeChild,
  setAttr,
  textOf,
  walk,
  type XmlElement,
} from "@/xlsx/xml";

const HEADER_FILL = "#F1F3F4";
/** Dropdowns list the first 499 labels (excel LLD §13). */
const LIST_END = 500;

export function freezeHeader(sheet: Worksheet): void {
  const views = ensureChild(sheet.root, "sheetViews", WORKSHEET_ORDER);
  const view =
    child(views, "sheetView") ??
    views.children[
      views.children.push(
        createElement(views, "sheetView", { workbookViewId: 0 }),
      ) - 1
    ];
  const el = view as XmlElement;
  if (child(el, "pane")) return;
  el.children.unshift(
    createElement(el, "pane", {
      ySplit: 1,
      topLeftCell: "A2",
      activePane: "bottomLeft",
      state: "frozen",
    }),
  );
}

export function styleHeader(
  wb: Workbook,
  sheet: Worksheet,
  width: number,
): void {
  for (let col = 0; col < width; col++)
    sheet.setStyle(
      1,
      col,
      wb.styles.headerStyle(sheet.style(1, col), HEADER_FILL),
    );
  freezeHeader(sheet);
}

export function setWidths(sheet: Worksheet, widths: readonly number[]): void {
  const cols = ensureChild(sheet.root, "cols", WORKSHEET_ORDER);
  cols.children = widths.map((width, i) =>
    createElement(cols, "col", {
      min: i + 1,
      max: i + 1,
      width,
      customWidth: 1,
    }),
  );
}

/** The filter over the header and job rows, with the name Excel expects beside it. */
export function addFilter(
  wb: Workbook,
  main: SheetRef,
  width: number,
  jobEnd: number,
): void {
  const sheet = wb.worksheet(main);
  if (child(sheet.root, "autoFilter") || width === 0) return;
  const last = columnName(width - 1);
  insertInOrder(
    sheet.root,
    createElement(sheet.root, "autoFilter", {
      ref: `A1:${last}${jobEnd}`,
    }),
    WORKSHEET_ORDER,
  );
  const quoted = /^\w+$/.test(main.name)
    ? main.name
    : `'${main.name.replace(/'/g, "''")}'`;
  wb.setDefinedName(
    "_xlnm._FilterDatabase",
    wb.sheets.findIndex((s) => s.path === main.path),
    `${quoted}!$A$1:$${last}$${jobEnd}`,
    true,
  );
}

// ---- dropdowns ----

interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function areas(sqref: string): Area[] {
  return sqref.split(/\s+/).flatMap((range) => {
    const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range);
    if (!m) return [];
    const [, a = "", r1, b, r2] = m;
    return [
      {
        left: columnIndex(a),
        right: columnIndex(b ?? a),
        top: Number(r1),
        bottom: Number(r2 ?? r1),
      },
    ];
  });
}

/** Every validation of the sheet, in both forms, with where it applies. */
function validations(sheet: Worksheet): { el: XmlElement; areas: Area[] }[] {
  return [...walk(sheet.root)]
    .filter((el) => el.local === "dataValidation")
    .map((el) => ({
      el,
      areas: areas(
        attr(el, "sqref") ??
          textOf([...walk(el)].find((n) => n.local === "sqref")),
      ),
    }));
}

/** The last row of our dropdown's source; null when the rule is not ours. */
function ourSource(
  el: XmlElement,
  tab: string,
): { first: number; last: number } | null {
  const shown = attr(el, "showErrorMessage");
  if (attr(el, "type") !== "list" || shown === "1" || shown === "true")
    return null;
  const formula = textOf(child(el, "formula1"));
  const m = /^'?(.*?)'?!\$A\$(\d+)(?::\$A(?:\$(\d+))?)?$/.exec(formula);
  if (!m || (m[1] as string).toLowerCase() !== tab.toLowerCase()) return null;
  return {
    first: Number(m[2]),
    last: m[3] === undefined ? MAX_ROW : Number(m[3]),
  };
}

const onColumn = (list: Area[], col: number): boolean =>
  list.some((a) => a.left <= col && a.right >= col && a.bottom >= 2);

function writeValidation(
  sheet: Worksheet,
  sqref: string,
  source: string,
): void {
  const list = ensureChild(sheet.root, "dataValidations", WORKSHEET_ORDER);
  const el = createElement(list, "dataValidation", {
    type: "list",
    allowBlank: 1,
    showErrorMessage: 0,
    sqref,
  });
  el.children = [createElement(el, "formula1", {}, source)];
  list.children.push(el);
  setAttr(list, "count", String(elements(list).length));
}

function removeValidation(sheet: Worksheet, el: XmlElement): void {
  const list = child(sheet.root, "dataValidations");
  if (!list) return;
  removeChild(list, el);
  if (elements(list).length === 0) removeChild(sheet.root, list);
  else setAttr(list, "count", String(elements(list).length));
}

/**
 * Our dropdown on one column, sourced from column A of `tab`: added where the
 * column has no validation, rewritten when its source no longer covers the
 * list. A user's rule is never touched.
 */
export function dropdown(
  sheet: Worksheet,
  col: number,
  lastRow: number,
  source: { tab: string; rows: number },
  add: boolean,
): void {
  const here = validations(sheet).filter((v) => onColumn(v.areas, col));
  const letter = columnName(col);
  const sqref = `${letter}2:${letter}${lastRow}`;
  const formula = `${source.tab}!$A$2:$A$${LIST_END}`;
  const drifted = here.filter((v) => {
    const ours = ourSource(v.el, source.tab);
    return (
      ours && (ours.first !== 2 || ours.last < Math.min(source.rows, LIST_END))
    );
  });
  for (const v of drifted) removeValidation(sheet, v.el);
  if (
    (add && here.length === 0) ||
    (drifted.length > 0 && drifted.length === here.length)
  )
    writeValidation(sheet, sqref, formula);
}

export function removeOurDropdown(
  sheet: Worksheet,
  col: number,
  tab: string,
): void {
  for (const v of validations(sheet))
    if (onColumn(v.areas, col) && ourSource(v.el, tab))
      removeValidation(sheet, v.el);
}

export const DROPDOWN_END = { main: MAX_ROW, statuses: LIST_END };

// ---- colour rules ----

interface Wanted {
  formula: string;
  dxf: number;
}

const formatting = (sheet: Worksheet): XmlElement[] =>
  [...walk(sheet.root)].filter((el) => el.local === "conditionalFormatting");

const ruleText = (rule: XmlElement): string =>
  textOf(child(rule, "formula") ?? child(rule, "f"));

/** Replaces our colour rules, ahead of the user's; nothing changes when they are as wanted. */
export function colourRules(
  wb: Workbook,
  sheet: Worksheet,
  schema: TrackerSchema,
  statusCol: number,
  width: number,
): void {
  const wanted: Wanted[] = ruleSpecs(schema.labels, schema.categories).flatMap(
    (spec) =>
      fileRuleFormula(spec, columnName(statusCol)).map((formula) => ({
        formula,
        dxf: wb.styles.fillDxf(spec.color),
      })),
  );
  const sqref = `A1:${columnName(Math.max(width, 1) - 1)}${MAX_ROW}`;
  const ours = formatting(sheet).flatMap((el) =>
    elements(el, "cfRule")
      .filter((r) => isOurFormula(ruleText(r)))
      .map((rule) => ({ el, rule })),
  );
  const same =
    ours.length === wanted.length &&
    ours.every(
      ({ el, rule }, i) =>
        attr(el, "sqref") === sqref &&
        ruleText(rule) === wanted[i]?.formula &&
        Number(attr(rule, "dxfId")) === wanted[i]?.dxf,
    );
  if (same) return;

  for (const { el, rule } of ours) {
    removeChild(el, rule);
    if (!child(el, "cfRule")) removeChild(sheet.root, el);
  }
  if (wanted.length === 0) return;
  // The user's rules keep their order, after ours.
  const theirs = formatting(sheet)
    .flatMap((el) => elements(el, "cfRule"))
    .filter((r) => attr(r, "priority") !== undefined)
    .sort((a, b) => Number(attr(a, "priority")) - Number(attr(b, "priority")));
  theirs.forEach((rule, i) =>
    setAttr(rule, "priority", String(wanted.length + i + 1)),
  );
  const block = createElement(sheet.root, "conditionalFormatting", { sqref });
  block.children = wanted.map(({ formula, dxf }, i) => {
    const rule = createElement(block, "cfRule", {
      type: "expression",
      dxfId: dxf,
      priority: i + 1,
    });
    rule.children = [createElement(rule, "formula", {}, formula)];
    return rule;
  });
  const first = sheet.root.children.findIndex(
    (n) => n.type === "element" && n.local === "conditionalFormatting",
  );
  if (first >= 0) sheet.root.children.splice(first, 0, block);
  else insertInOrder(sheet.root, block, WORKSHEET_ORDER);
}

export const fileVersion = (
  schema: TrackerSchema,
  statusCol: number,
  header: readonly unknown[],
): string =>
  formattingVersion(
    schema.labels,
    statusCol,
    schema.categories,
    headerWidth(header),
    "file1",
  );
