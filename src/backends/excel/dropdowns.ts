/** The Status and Category dropdowns: lists taken from another tab, any other text still allowed. */
import { columnLetter } from "@/tracker/formulas";
import { MAX_ROW, parseSqref, sqrefText, type Bounds } from "./refs";
import { insertInOrder, SHEET_ORDER } from "./workbook";
import type { Worksheet } from "./worksheet";
import type { XmlElement } from "./xml";

/** One dropdown or other input rule; Excel keeps some in the extension list, with the parts as elements. */
interface Rule {
  el: XmlElement;
  list: XmlElement;
  sqref: string;
  source: XmlElement | undefined;
}

function rules(sheet: Worksheet): Rule[] {
  const out: Rule[] = [];
  for (const list of sheet.root.descendants()) {
    if (list.local !== "dataValidations") continue;
    for (const el of list.elements("dataValidation")) {
      const first = el.child("formula1");
      out.push({
        el,
        list,
        sqref: el.get("sqref") ?? el.child("sqref")?.text() ?? "",
        source: first?.child("f") ?? first,
      });
    }
  }
  return out;
}

/** The rule on a cell (0-based column), if any. */
const ruleAt = (
  sheet: Worksheet,
  row: number,
  column: number,
): Rule | undefined =>
  rules(sheet).find((r) =>
    parseSqref(r.sqref).some(
      (b) =>
        b.top <= row &&
        b.bottom >= row &&
        b.left <= column + 1 &&
        b.right >= column + 1,
    ),
  );

/** `Statuses!$A$2:$A$17`: the filled part of column A, so the list shows no blanks. */
export const listSource = (tab: string, items: number): string =>
  `${/^\w+$/.test(tab) ? tab : `'${tab}'`}!$A$2:$A$${Math.max(items, 1) + 1}`;

const plain = (source: string | undefined): string =>
  (source ?? "").replace(/'/g, "").toLowerCase();

/** Ours: a list from column A of `tab`, whatever its rows, that does not refuse other text. */
function isOurs(rule: Rule, tab: string): boolean {
  const strict = rule.el.get("showErrorMessage");
  const source = plain(rule.source?.text());
  const prefix = tab.toLowerCase() + "!";
  return (
    rule.el.get("type") === "list" &&
    strict !== "1" &&
    strict !== "true" &&
    source.startsWith(prefix) &&
    /^\$a\$\d+:\$a(\$?\d+)?$/.test(source.slice(prefix.length))
  );
}

export const hasDropdown = (sheet: Worksheet, column: number): boolean =>
  ruleAt(sheet, 2, column) !== undefined;

/** Whether our dropdown on the column lists other rows than it should. */
export function dropdownDrifted(
  sheet: Worksheet,
  column: number,
  tab: string,
  source: string,
): boolean {
  const rule = ruleAt(sheet, 2, column);
  return (
    rule !== undefined &&
    isOurs(rule, tab) &&
    plain(rule.source?.text()) !== plain(source)
  );
}

export function setDropdownSource(
  sheet: Worksheet,
  column: number,
  source: string,
): void {
  ruleAt(sheet, 2, column)?.source?.setText(source);
}

export function addDropdown(
  sheet: Worksheet,
  column: number,
  source: string,
): void {
  const { root } = sheet;
  let list = root.child("dataValidations");
  if (list === undefined) {
    list = root.make("dataValidations");
    insertInOrder(root, list, SHEET_ORDER);
  }
  const formula = root.make("formula1");
  formula.setText(source);
  const letter = columnLetter(column);
  list.children.push(
    root.make(
      "dataValidation",
      {
        type: "list",
        allowBlank: 1,
        sqref: `${letter}2:${letter}${MAX_ROW}`,
      },
      [formula],
    ),
  );
  list.set("count", list.elements().length);
}

/** What is left of an area without one column (1-based). */
const without = (b: Bounds, column: number): Bounds[] =>
  [
    { ...b, right: Math.min(b.right, column - 1) },
    { ...b, left: Math.max(b.left, column + 1) },
  ].filter((part) => part.left <= part.right);

/** Removes our dropdown from the column; other columns with the same list, and a rule of the user's, keep theirs. True when something was removed. */
export function removeDropdown(
  sheet: Worksheet,
  column: number,
  tab: string,
): boolean {
  const rule = ruleAt(sheet, 2, column);
  if (rule === undefined || !isOurs(rule, tab)) return false;
  const rest = parseSqref(rule.sqref).flatMap((b) =>
    b.left <= column + 1 && b.right >= column + 1
      ? without(b, column + 1)
      : [b],
  );
  if (rest.length > 0) {
    if (rule.el.attrs.has("sqref")) rule.el.set("sqref", sqrefText(rest));
    else rule.el.child("sqref")?.setText(sqrefText(rest));
    return true;
  }
  rule.list.remove(rule.el);
  const left = rule.list.elements().length;
  if (left > 0) rule.list.set("count", left);
  else removeEmpty(sheet.root, rule.list);
  return true;
}

/** Removes an emptied element and the extension entry around it: Excel refuses an empty list. */
function removeEmpty(root: XmlElement, el: XmlElement): void {
  for (const parent of [root, ...root.descendants()])
    if (parent.elements().includes(el)) {
      parent.remove(el);
      if (parent !== root && parent.elements().length === 0)
        removeEmpty(root, parent);
      return;
    }
}
