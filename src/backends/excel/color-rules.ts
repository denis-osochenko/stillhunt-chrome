/** Our colour rules on the tracker tab, told from the user's by the marker in their formula. */
import type { RuleSpec } from "@/tracker/colors";
import {
  columnLetter,
  compactRuleFormula,
  isOurFormula,
} from "@/tracker/formulas";
import { MAX_ROW, parseSqref } from "./refs";
import type { Styles } from "./styles";
import { insertInOrder, SHEET_ORDER } from "./workbook";
import type { Worksheet } from "./worksheet";
import type { XmlElement } from "./xml";

const ruleText = (rule: XmlElement): string =>
  rule.child("formula")?.text() ?? "";

interface Found {
  /** The `conditionalFormatting` element with the area. */
  area: XmlElement;
  rule: XmlElement;
}

function allRules(sheet: Worksheet): Found[] {
  return sheet.root
    .elements("conditionalFormatting")
    .flatMap((area) => area.elements("cfRule").map((rule) => ({ area, rule })));
}

const ourRules = (sheet: Worksheet): Found[] =>
  allRules(sheet).filter(({ rule }) => isOurFormula(ruleText(rule)));

/** The formula texts of all rules, for tests and checks. */
export const ruleFormulas = (sheet: Worksheet): string[] =>
  allRules(sheet).map(({ rule }) => ruleText(rule));

/** Whether the rules in the file are exactly the ones the tabs ask for, over all jobs. */
export function rulesCurrent(
  sheet: Worksheet,
  styles: Styles,
  specs: readonly RuleSpec[],
  statusColumn: number,
  width: number,
  last: number,
): boolean {
  const found = ourRules(sheet);
  const column = columnLetter(statusColumn);
  return (
    found.length === specs.length &&
    specs.every((spec, i) => {
      const { area, rule } = found[i] as Found;
      const areas = parseSqref(area.get("sqref") ?? "");
      const [b] = areas;
      return (
        areas.length === 1 &&
        b !== undefined &&
        b.top === 1 &&
        b.left === 1 &&
        b.right === width &&
        b.bottom >= last &&
        ruleText(rule) === compactRuleFormula(spec, column) &&
        styles.paintOf(Number(rule.get("dxfId") ?? -1)) ===
          spec.color.toUpperCase()
      );
    })
  );
}

/** Replaces our rules; the user's keep their place and win where both paint a cell. */
export function writeRules(
  sheet: Worksheet,
  styles: Styles,
  specs: readonly RuleSpec[],
  statusColumn: number,
  width: number,
): void {
  const { root } = sheet;
  for (const { area, rule } of ourRules(sheet)) {
    area.remove(rule);
    if (area.elements("cfRule").length === 0) root.remove(area);
  }
  // Newer rules in the extension list share the same numbering.
  let priority = [...root.descendants()]
    .filter((e) => e.local === "cfRule")
    .reduce((max, r) => Math.max(max, Number(r.get("priority") ?? 0)), 0);
  for (const spec of specs) {
    const area = root.make("conditionalFormatting", {
      sqref: `A1:${columnLetter(width - 1)}${MAX_ROW}`,
    });
    const formula = root.make("formula");
    formula.setText(compactRuleFormula(spec, columnLetter(statusColumn)));
    area.children = [
      root.make(
        "cfRule",
        {
          type: "expression",
          dxfId: styles.paint(spec.color),
          priority: ++priority,
        },
        [formula],
      ),
    ];
    insertInOrder(root, area, SHEET_ORDER);
  }
}
