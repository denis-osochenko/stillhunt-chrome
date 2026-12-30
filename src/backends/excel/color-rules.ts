/** The tracker's own colour rules on the main tab, beside the user's own conditional formatting. */
import type { RuleSpec } from "@/tracker/colors";
import { columnLetter, isOurFormula } from "@/tracker/formulas";
import { formatRange, MAX_ROW, parseSqref } from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { XmlElement } from "./ooxml/xml";
import { excelRuleFormula } from "./rule-formula";
import type { Workbook } from "./workbook";

interface Wanted {
  formula: string;
  color: string;
}

interface Rule {
  el: XmlElement;
  owner: XmlElement;
  ours: boolean;
  /** Undefined for the second half of a data bar in the extension list: it applies with its first half. */
  priority: number | undefined;
}

/** Every conditional format of the tab in the order it applies, the ones in the extension list too. */
function allRules(sheet: Sheet): Rule[] {
  const ext = sheet.root.first("extLst");
  const owners = [
    ...sheet.root.all("conditionalFormatting"),
    ...(ext === undefined ? [] : ext.descendants("conditionalFormatting")),
  ];
  return owners
    .flatMap((owner) =>
      owner.all("cfRule").map((el) => ({
        el,
        owner,
        ours: isOurFormula(el.first("formula")?.text() ?? ""),
        priority: el.int("priority"),
      })),
    )
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || 0);
}

export const ourRuleCount = (sheet: Sheet): number =>
  allRules(sheet).filter((r) => r.ours).length;

/** Whether our rules are the wanted ones, in order, over every column with a header and every row up to `lastRow`. */
function upToDate(
  wb: Workbook,
  ours: readonly Rule[],
  wanted: readonly Wanted[],
  width: number,
  lastRow: number,
): boolean {
  return (
    ours.length === wanted.length &&
    wanted.every(({ formula, color }, i) => {
      const { el, owner } = ours[i] as Rule;
      const areas = parseSqref(owner.get("sqref") ?? "");
      const [area] = areas;
      return (
        el.first("formula")?.text() === formula &&
        wb.styles.ruleColor(el.int("dxfId") ?? -1) === color.toUpperCase() &&
        areas.length === 1 &&
        area?.r1 === 1 &&
        area.c1 === 0 &&
        area.c2 === width - 1 &&
        area.r2 >= lastRow
      );
    })
  );
}

/**
 * Replaces our rules when they differ from `specs`. New ones come after the
 * user's rules; ones that were there keep their place among them. A rule with
 * more labels than Excel can take is left out: Excel would not open the file.
 */
export function updateColorRules(
  wb: Workbook,
  sheet: Sheet,
  specs: readonly RuleSpec[],
  statusCol: number,
  width: number,
): void {
  const rules = allRules(sheet);
  const ours = rules.filter((r) => r.ours);
  const column = columnLetter(statusCol);
  const lastRow = Math.max(2, ...sheet.rowNumbers());
  const wanted = specs.flatMap((spec): Wanted[] => {
    const formula = excelRuleFormula(spec, column);
    return formula === null ? [] : [{ formula, color: spec.color }];
  });
  if (upToDate(wb, ours, wanted, width, lastRow)) return;
  for (const { el, owner } of ours) {
    owner.remove(el);
    if (owner.all("cfRule").length === 0) sheet.root.remove(owner);
  }
  const first = rules.findIndex((r) => r.ours);
  const numbers = (of: readonly Rule[]) =>
    of.flatMap(({ el, ours, priority }) =>
      ours || priority === undefined ? [] : [{ el, priority }],
    );
  const before = numbers(first < 0 ? rules : rules.slice(0, first));
  const after = first < 0 ? [] : numbers(rules.slice(first));
  let priority = Math.max(0, ...before.map((r) => r.priority));
  const owner = sheet.root.make("conditionalFormatting", {
    sqref: formatRange({ r1: 1, c1: 0, r2: MAX_ROW, c2: width - 1 }),
  });
  for (const { formula, color } of wanted) {
    const el = owner.make("cfRule", {
      type: "expression",
      dxfId: wb.styles.ruleFill(color),
      priority: ++priority,
    });
    el.add(el.make("formula")).setText(formula);
    owner.add(el);
  }
  if (wanted.length > 0) sheet.insert(owner);
  // The user's rules under ours keep their order; numbers only change to make room.
  for (const r of after) {
    if (r.priority <= priority) r.el.set("priority", ++priority);
    else priority = r.priority;
  }
  sheet.touch();
}
