/** Our colour rules and dropdowns in the job tab. The user's own are never changed (Excel storage HLD §2 E8). */
import { ruleSpecs } from "@/tracker/colors";
import {
  columnLetter,
  excelRuleFormula,
  isOurFormula,
} from "@/tracker/formulas";
import type { TrackerSchema } from "@/tracker/types";
import type { Book, Tab } from "./xlsx/book";
import { MAX_ROW, parseBoxes, quoteSheet } from "./xlsx/refs";
import { SHEET_ORDER } from "./xlsx/sheet-order";
import type { XmlElement } from "./xlsx/xml";

const FIRST_DATA_ROW = 2;
/** How far down the tab with the choices a dropdown looks. */
const LAST_CHOICE = 1000;

const formulaOf = (rule: XmlElement): string =>
  rule.first("formula")?.text ?? "";

/** Brings our colour rules to what the labels and colours ask for; does nothing when they are right. */
export function updateColours(
  book: Book,
  schema: Pick<TrackerSchema, "labels" | "categories">,
  statusCol: number,
  width: number,
): void {
  const { part } = book.main;
  const sheet = book.pkg.root(part);
  const lists = sheet.all("conditionalFormatting");
  const ours = lists.flatMap((list) =>
    list
      .all("cfRule")
      .filter((rule) => isOurFormula(formulaOf(rule)))
      .map((rule) => ({ list, rule })),
  );
  const priority = (rule: XmlElement): number =>
    Number(rule.attr("priority") ?? 0);
  ours.sort((a, b) => priority(a.rule) - priority(b.rule));
  const sqref = `A1:${columnLetter(width - 1)}${MAX_ROW}`;
  const wanted = ruleSpecs(schema.labels, schema.categories).flatMap((spec) => {
    const formula = excelRuleFormula(spec, columnLetter(statusCol));
    return formula === null ? [] : [{ formula, color: spec.color }];
  });
  const right =
    ours.length === wanted.length &&
    ours.every(({ list, rule }, i) => {
      const w = wanted[i];
      return (
        list.attr("sqref") === sqref &&
        formulaOf(rule) === w?.formula &&
        book.styles.ruleFill(Number(rule.attr("dxfId") ?? -1)) === w.color
      );
    });
  if (right) return;
  book.pkg.edit(part);
  for (const { list, rule } of ours) {
    list.remove(rule);
    if (list.elements().length === 0) sheet.remove(list);
  }
  // After the user's rules, wherever those are kept: where both match, the user's wins.
  let last = Math.max(
    0,
    ...[...lists, ...(sheet.first("extLst")?.deep() ?? [])]
      .flatMap((e) => (e.name === "cfRule" ? [e] : e.all("cfRule")))
      .map(priority),
  );
  for (const { formula, color } of wanted) {
    const list = sheet.make("conditionalFormatting", { sqref });
    const rule = sheet.make("cfRule", {
      type: "expression",
      dxfId: book.styles.ruleFormat(color),
      priority: ++last,
    });
    const f = sheet.make("formula");
    f.text = formula;
    rule.children.push(f);
    list.children.push(rule);
    sheet.put(list, SHEET_ORDER);
  }
}

interface Check {
  rule: XmlElement;
  /** The element that holds the formula of the choices. */
  source: XmlElement | undefined;
}

/** The dropdown or other check on the first data cell of a column; newer programs keep some in the extension list. */
function checkOn(sheet: XmlElement, col: number): Check | null {
  const rules = [
    ...(sheet.first("dataValidations")?.elements() ?? []),
    ...[...(sheet.first("extLst")?.deep() ?? [])].filter(
      (e) => e.name === "dataValidation",
    ),
  ];
  for (const rule of rules) {
    const boxes = parseBoxes(
      rule.attr("sqref") ?? rule.first("sqref")?.text ?? "",
    );
    const covers = boxes.some(
      (b) =>
        b.r1 <= FIRST_DATA_ROW &&
        FIRST_DATA_ROW <= b.r2 &&
        b.c1 <= col &&
        col <= b.c2,
    );
    if (!covers) continue;
    const formula = rule.first("formula1");
    return { rule, source: formula?.first("f") ?? formula };
  }
  return null;
}

const choices = (tab: Tab): string =>
  `${quoteSheet(tab.title)}!$A$${FIRST_DATA_ROW}:$A$${LAST_CHOICE}`;

/** The first row our dropdown on `from` reads, wherever a change to that tab has shifted it; null for the user's own. */
function firstChoice(check: Check, from: Tab): number | null {
  if (check.rule.attr("type") !== "list") return null;
  const m = /^=?(.+)!\$A\$(\d+)(?::\$A(?:\$\d+)?)?$/.exec(
    check.source?.text.trim() ?? "",
  );
  const title = m?.[1]?.replace(/^'|'$/g, "").replace(/''/g, "'");
  return title?.toLowerCase() === from.title.toLowerCase()
    ? Number(m?.[2])
    : null;
}

/** Offers the first column of `from` in a column (1-based) of `tab`. With `add` a column without any check gets the dropdown. */
export function updateDropdown(
  book: Book,
  tab: Tab,
  col: number,
  from: Tab,
  add: boolean,
): void {
  const sheet = book.pkg.root(tab.part);
  const current = checkOn(sheet, col);
  if (current !== null) {
    const row = firstChoice(current, from);
    if (row === null || row === FIRST_DATA_ROW || !current.source) return;
    book.pkg.edit(tab.part);
    current.source.text = choices(from);
    return;
  }
  if (!add) return;
  book.pkg.edit(tab.part);
  const list =
    sheet.first("dataValidations") ??
    sheet.put(sheet.make("dataValidations"), SHEET_ORDER);
  const letter = columnLetter(col - 1);
  // No error is shown for another value: a status can be typed.
  const rule = sheet.make("dataValidation", {
    type: "list",
    allowBlank: 1,
    sqref: `${letter}${FIRST_DATA_ROW}:${letter}${MAX_ROW}`,
  });
  const formula = sheet.make("formula1");
  formula.text = choices(from);
  rule.children.push(formula);
  list.children.push(rule);
  list.set("count", list.elements().length);
}

/** Takes our dropdown off a column. */
export function removeDropdown(
  book: Book,
  tab: Tab,
  col: number,
  from: Tab,
): void {
  const sheet = book.pkg.root(tab.part);
  const current = checkOn(sheet, col);
  if (current === null || firstChoice(current, from) === null) return;
  book.pkg.edit(tab.part);
  takeOut(sheet, current.rule);
}

/** Removes an element, and what holds it when nothing else is left there: an empty list is not allowed. */
function takeOut(root: XmlElement, el: XmlElement): void {
  const parent = [root, ...root.deep()].find((e) => e.children.includes(el));
  if (parent === undefined) return;
  parent.remove(el);
  const left = parent.elements().length;
  if (left === 0 && parent !== root) takeOut(root, parent);
  else if (parent.attr("count") !== undefined) parent.set("count", left);
}
