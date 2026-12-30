/** Our colour rules in a file (excel LLD §8.1): found by their marker, compared, replaced as a whole. */
import { headerWidth, ruleSpecs } from "@/tracker/colors";
import { fileRuleFormulas } from "@/tracker/file-rules";
import { columnLetter, isOurFormula } from "@/tracker/formulas";
import type { TrackerSchema } from "@/tracker/types";
import type { Cell } from "@/tracker/parse";
import type { Styles } from "./ooxml/styles";
import { columnLetters, MAX_ROW, parseSqref, printSqref } from "./ooxml/refs";
import type { Worksheet } from "./ooxml/worksheet";
import { escape, type El } from "./ooxml/xml";

export interface FileRule {
  formula: string;
  color: string;
  area: string;
}

/** Spaces outside texts do not count: Excel and Google write formulas again in their own way. */
const plain = (formula: string): string =>
  formula
    .replace(/^=/, "")
    .split('"')
    .map((part, i) => (i % 2 === 0 ? part.replace(/\s+/g, "") : part))
    .join('"');

/** The rules the file should have, in the order of the categories. */
export function expectedRules(
  schema: TrackerSchema,
  header: readonly Cell[],
): FileRule[] {
  const status = schema.columns.Status;
  const width = headerWidth(header);
  if (status === undefined || width === 0) return [];
  const area = `A1:${columnLetters(width)}${MAX_ROW}`;
  return ruleSpecs(schema.labels, schema.categories).flatMap((spec) =>
    fileRuleFormulas(spec, columnLetter(status)).map((formula) => ({
      formula,
      color: spec.color,
      area,
    })),
  );
}

interface Found extends FileRule {
  rule: El;
  block: El;
}

function ourRules(sheet: Worksheet, styles: Styles): Found[] {
  return sheet.frame.all("conditionalFormatting").flatMap((block) =>
    block.all("cfRule").flatMap((rule) => {
      const formula = rule.child("formula")?.text ?? "";
      if (!isOurFormula(formula)) return [];
      const dxf = rule.attr("dxfId");
      return [
        {
          rule,
          block,
          formula,
          color: (dxf && styles.dxfColor(Number(dxf))) ?? "",
          area: printSqref(parseSqref(block.attr("sqref") ?? "") ?? []),
        },
      ];
    }),
  );
}

/** Whether our rules in the tab are exactly `expected`. */
export function rulesInPlace(
  sheet: Worksheet,
  styles: Styles,
  expected: readonly FileRule[],
): boolean {
  const found = ourRules(sheet, styles);
  return (
    found.length === expected.length &&
    found.every((f, i) => {
      const e = expected[i] as FileRule;
      return (
        plain(f.formula) === plain(e.formula) &&
        f.color === e.color &&
        f.area === e.area
      );
    })
  );
}

/** Replaces our rules; the user's keep their place and win over ours. */
export function replaceRules(
  sheet: Worksheet,
  styles: Styles,
  expected: readonly FileRule[],
): void {
  const old = ourRules(sheet, styles);
  const ours = new Set(old.map((f) => f.rule));
  const whole = new Set(
    old
      .map((f) => f.block)
      .filter((b) => b.all("cfRule").every((r) => ours.has(r))),
  );
  sheet.remove([
    ...whole,
    ...old.filter((f) => !whole.has(f.block)).map((f) => f.rule),
  ]);
  const priorities = [...sheet.frame.descendants()]
    .filter((e) => e.name === "cfRule")
    .map((r) => Number(r.attr("priority") ?? 0) || 0);
  let priority = Math.max(0, ...priorities);
  const p = sheet.prefix;
  const xml = expected
    .map(
      (e) =>
        `<${p}conditionalFormatting sqref="${e.area}"><${p}cfRule type="expression" dxfId="${styles.dxf(e.color)}" priority="${++priority}"><${p}formula>${escape(e.formula)}</${p}formula></${p}cfRule></${p}conditionalFormatting>`,
    )
    .join("");
  if (xml !== "") sheet.insertBlock("conditionalFormatting", xml);
}
