import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs, type RuleSpec } from "@/tracker/colors";
import { isOurFormula, matchesSpec, ruleFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import { evaluate } from "@@/test/helpers/excel-formula";
import { excelRuleFormula } from "./rules";

const CELLS = [
  "",
  "   ",
  "Saved",
  "saved ",
  "Applied, Offer",
  "Offer,Applied",
  "Applied;  Tech   interview",
  "Applied\nRejected",
  "Applied\r\nTech interview",
  "Applied,",
  "Applied,,,,",
  ",",
  "Unknown thing",
  "Applied, Mystery",
  "Tech interview",
];

const spec = (labels: string[], fallback?: RuleSpec["fallback"]): RuleSpec => ({
  kind: "category",
  category: "Saved",
  color: "#FFFFFF",
  labels,
  ...(fallback ? { fallback } : {}),
});

describe("excelRuleFormula", () => {
  const specs = ruleSpecs(SEED_LABELS, SEED_CATEGORIES);

  it("paints the same cells as the Google Sheets rule and its mirror", () => {
    expect(specs.length).toBeGreaterThan(1);
    for (const spec of specs)
      for (const cell of CELLS) {
        const expected = matchesSpec(cell, spec);
        expect(
          evaluate(excelRuleFormula(spec, "D"), cell),
          `${JSON.stringify(cell)} in ${spec.labels.join("/")}`,
        ).toBe(expected);
        expect(evaluate(ruleFormula(spec, "D"), cell)).toBe(expected);
      }
  });

  it("is marked as ours, also when nothing can match", () => {
    const formula = excelRuleFormula(spec([]), "D");
    expect(isOurFormula(formula)).toBe(true);
    expect(evaluate(formula, "Saved")).toBe(false);
  });

  it("keeps every literal within Excel's 255 characters and the whole within 8192", () => {
    const labels = Array.from({ length: 40 }, (_, i) => `Label number ${i}`);
    const formula = excelRuleFormula(spec(labels, { known: labels }), "D");
    const literals = formula.match(/"(?:[^"]|"")*"/g) ?? [];
    expect(Math.max(...literals.map((l) => l.length))).toBeLessThan(255);
    expect(formula.length).toBeLessThan(8000);
    expect(evaluate(formula, "Applied, Label number 39")).toBe(true);
  });

  it("escapes quotes in labels", () => {
    const formula = excelRuleFormula(spec(['the "one"']), "D");
    expect(evaluate(formula, 'The "One"')).toBe(true);
  });
});
