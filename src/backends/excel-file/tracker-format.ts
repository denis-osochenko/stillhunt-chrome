// Our colour rules, dropdowns and formatting version (excel LLD §4.5): what is
// out of place is planned against what the file holds, then written.
import * as ops from "../ops/table-ops";
import { upsertSetting } from "../ops/settings-ops";
import type { SideTab } from "../ops/tabs";
import { parseArea } from "../ooxml/a1";
import type { Sheet } from "../ooxml/sheet";
import { insertChild, removeChild, tidyList } from "../ooxml/sheet-parts";
import type { Workbook } from "../ooxml/workbook";
import {
  attr,
  child,
  descendants,
  element,
  elements,
  escapeText,
  prefixOf,
  setAttr,
  textOf,
  type XmlElement,
} from "../ooxml/xml";
import { excelRuleFormula } from "./rule-formula";
import { sideTitle } from "./side-tabs";
import type { FormatPlan, TrackerState } from "./types";
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { columnLetter, isOurFormula } from "@/tracker/formulas";
import { parseSettings } from "@/tracker/tabs";
import type { Cell } from "@/tracker/parse";

const LAST_ROW = 1048576;
const CATEGORY_COLUMN = 1;
const isOurs = (rule: XmlElement): boolean => {
  const formula = child(rule, "formula");
  return !!formula && isOurFormula(textOf(formula));
};

// ---- colour rules ----

type Rules = NonNullable<FormatPlan["rules"]>;

function rulesInPlace(wb: Workbook, sheet: Sheet, wanted: Rules): boolean {
  const formats = elements(sheet.root, "conditionalFormatting");
  const all = formats.flatMap((f) => elements(f, "cfRule"));
  if (all.filter(isOurs).length !== wanted.list.length) return false;
  const inOrder = wanted.list.every(({ formula, color }, i) => {
    const format = formats[i];
    const rules = format ? elements(format, "cfRule") : [];
    const rule = rules[0];
    const text = rule && child(rule, "formula");
    return (
      !!format &&
      !!rule &&
      !!text &&
      rules.length === 1 &&
      attr(format, "sqref") === wanted.ref &&
      textOf(text) === formula &&
      Number(attr(rule, "priority")) === i + 1 &&
      wb.styles().dxfFill(Number(attr(rule, "dxfId"))) === color.toUpperCase()
    );
  });
  return (
    inOrder &&
    all
      .filter((r) => !isOurs(r))
      .every((r) => Number(attr(r, "priority")) > wanted.list.length)
  );
}

function writeRules(wb: Workbook, sheet: Sheet, wanted: Rules): void {
  const root = sheet.root;
  for (const format of elements(root, "conditionalFormatting")) {
    for (const rule of elements(format, "cfRule").filter(isOurs))
      removeChild(format, rule);
    if (elements(format, "cfRule").length === 0) removeChild(root, format);
  }
  const theirs = elements(root, "conditionalFormatting");
  const rules = theirs.flatMap((f) => elements(f, "cfRule"));
  const count = wanted.list.length;
  // The user's keep their order; they make room for ours where they must.
  if (rules.some((r) => Number(attr(r, "priority")) <= count))
    for (const rule of rules)
      setAttr(rule, "priority", Number(attr(rule, "priority")) + count);
  const p = prefixOf(root.name);
  const made = wanted.list.map(({ formula, color }, i) => {
    const rule = element(
      `${p}cfRule`,
      { type: "expression", dxfId: wb.styles().dxf(color), priority: i + 1 },
      [element(`${p}formula`, {}, [escapeText(formula)])],
    );
    return element(`${p}conditionalFormatting`, { sqref: wanted.ref }, [rule]);
  });
  const first = theirs[0];
  if (first) root.children.splice(root.children.indexOf(first), 0, ...made);
  else for (const format of made) insertChild(root, format);
  sheet.touch();
}

// ---- dropdowns ----

/** A validation's cells: an attribute, or a child in the `x14` form. */
function sqrefOf(e: XmlElement): string {
  const own = child(e, "sqref");
  return own ? textOf(own) : (attr(e, "sqref") ?? "");
}

/** Every validation, the `x14` form included, with its cells. */
function validations(sheet: Sheet): { e: XmlElement; sqref: string }[] {
  return descendants(sheet.root, "dataValidation").map((e) => ({
    e,
    sqref: sqrefOf(e),
  }));
}

const covers = (sqref: string, row: number, col: number): boolean =>
  sqref
    .trim()
    .split(/\s+/)
    .some((area) => {
      const { rows, cols } = parseArea(area);
      return (
        rows[0] <= row && row <= rows[1] && cols[0] <= col && col <= cols[1]
      );
    });

/** The first row of our list's source; null when the dropdown is not ours. */
function ourSource(e: XmlElement, title: string): number | null {
  const formula = descendants(e, "formula1")[0];
  const error = attr(e, "showErrorMessage");
  if (!formula || attr(e, "type") !== "list") return null;
  if (error === "1" || error === "true") return null;
  const m = /^=?'?([^'!]+)'?!\$A\$?(\d+):\$?A\$?\d*$/.exec(textOf(formula));
  return m && m[1]?.toLowerCase() === title.toLowerCase() ? Number(m[2]) : null;
}

/** What to do with a dropdown: put it (true), take it away (false) or nothing. */
function dropdownPlan(
  sheet: Sheet,
  col: number,
  title: string,
  wanted: boolean,
): boolean | null {
  const list = validations(sheet);
  const ours = list.filter(
    (v) => ourSource(v.e, title) !== null && covers(v.sqref, 2, col),
  );
  if (!wanted) return ours.length > 0 ? false : null;
  if (ours.some((v) => ourSource(v.e, title) !== 2)) return true;
  return list.some((v) => covers(v.sqref, 2, col)) ? null : true;
}

/** Takes our dropdown off the column, in the plain and the `x14` lists. */
function removeDropdown(root: XmlElement, col: number, title: string): void {
  const prune = (parent: XmlElement, list: XmlElement) => {
    const ours = elements(list, "dataValidation").filter(
      (e) => ourSource(e, title) !== null && covers(sqrefOf(e), 2, col),
    );
    if (ours.length === 0) return false;
    for (const e of ours) removeChild(list, e);
    tidyList(parent, list);
    return true;
  };
  const plain = child(root, "dataValidations");
  if (plain) prune(root, plain);
  const extensions = child(root, "extLst");
  if (!extensions) return;
  let emptied = false;
  for (const ext of elements(extensions, "ext"))
    for (const list of elements(ext, "dataValidations"))
      if (prune(ext, list) && elements(ext).length === 0) {
        removeChild(extensions, ext);
        emptied = true;
      }
  if (emptied && elements(extensions).length === 0)
    removeChild(root, extensions);
}

function writeDropdown(
  sheet: Sheet,
  col: number,
  title: string,
  on: boolean,
): void {
  const root = sheet.root;
  removeDropdown(root, col, title);
  sheet.touch();
  if (!on) return;
  const p = prefixOf(root.name);
  const letter = columnLetter(col);
  const tab = /^\w+$/.test(title) ? title : `'${title.replace(/'/g, "''")}'`;
  const made = element(
    `${p}dataValidation`,
    {
      type: "list",
      allowBlank: 1,
      showErrorMessage: 0,
      sqref: `${letter}2:${letter}${LAST_ROW}`,
    },
    [element(`${p}formula1`, {}, [`${tab}!$A$2:$A$1000`])],
  );
  let into = child(root, "dataValidations");
  if (!into)
    into = insertChild(root, element(`${p}dataValidations`, { count: 0 }));
  if (into.close === "") into.close = `</${into.name}>`;
  into.open = into.open.replace(/\s*\/>$/, ">");
  into.children.push(made);
  setAttr(into, "count", elements(into).length);
}

// ---- plan and apply ----

export interface Planned {
  format?: FormatPlan;
  /** The Settings table with the new formatting version. */
  settings?: Cell[][];
}

/**
 * What formatting the file needs. `state.doc` must hold the tables as they will
 * be once the change is made. SchemaInvalid without a Status column.
 */
export function planFormat(wb: Workbook, state: TrackerState): Planned {
  const doc = ops.withSeedTabs(state.doc);
  const { schema } = ops.parseDocument(doc);
  const status = schema.columns.Status;
  if (status === undefined) ops.ensureFormatting(doc); // throws the reason
  const column = status as number;
  const header = doc.tables.main[0] ?? [];
  const width = headerWidth(header);
  const sheet = wb.sheet(state.main);
  const format: FormatPlan = {};

  const rules: Rules = {
    ref: `A1:${columnLetter(width - 1)}${LAST_ROW}`,
    list: ruleSpecs(schema.labels, schema.categories).map((spec) => ({
      formula: excelRuleFormula(spec, columnLetter(column)),
      color: spec.color,
    })),
  };
  if (!rulesInPlace(wb, sheet, rules)) format.rules = rules;

  const single = schema.statusMode === "single";
  const titles = {
    statuses: state.tabs.statuses ?? sideTitle(wb, "statuses", state.main),
    categories:
      state.tabs.categories ?? sideTitle(wb, "categories", state.main),
  };
  const wanted = dropdownPlan(sheet, column, titles.statuses, single);
  if (wanted !== null) format.statusDropdown = { column, on: wanted };
  const statuses = state.tabs.statuses;
  if (
    statuses === undefined ||
    dropdownPlan(wb.sheet(statuses), CATEGORY_COLUMN, titles.categories, true)
  )
    format.categoryDropdown = true;

  const out: Planned = {};
  if (Object.keys(format).length > 0) out.format = format;
  const version = formattingVersion(
    schema.labels,
    column,
    schema.categories,
    width,
  );
  if (parseSettings(doc.tables.settings).formattingVersion !== version)
    out.settings = upsertSetting(
      doc.tables.settings,
      "Formatting version",
      version,
    );
  return out;
}

export function applyFormat(
  wb: Workbook,
  main: string,
  tabs: Partial<Record<SideTab, string>>,
  plan: FormatPlan,
): void {
  const sheet = wb.sheet(main);
  if (plan.rules) writeRules(wb, sheet, plan.rules);
  const statuses = tabs.statuses ?? sideTitle(wb, "statuses", main);
  if (plan.statusDropdown) {
    const { column, on } = plan.statusDropdown;
    writeDropdown(sheet, column, statuses, on);
  }
  if (plan.categoryDropdown && wb.tab(statuses))
    writeDropdown(
      wb.sheet(statuses),
      CATEGORY_COLUMN,
      tabs.categories ?? sideTitle(wb, "categories", main),
      true,
    );
}
