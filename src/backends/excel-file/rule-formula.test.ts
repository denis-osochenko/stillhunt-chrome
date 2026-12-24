import { describe, expect, it, vi } from "vitest";
import { excelRuleFormula, matchesExcelRule } from "./rule-formula";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs, type RuleSpec } from "@/tracker/colors";
import { matchesSpec } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import type { LabelDef } from "@/tracker/types";

const many = (n: number): LabelDef[] => [
  ...SEED_LABELS,
  ...Array.from({ length: n }, (_, i) => ({
    label: `Custom  "step" ${i}`,
    category: SEED_CATEGORIES[i % SEED_CATEGORIES.length]?.name ?? "",
  })),
];
const literals = (f: string): string[] =>
  [...f.matchAll(/"((?:[^"]|"")*)"/g)].map((m) =>
    (m[1] as string).replace(/""/g, '"'),
  );

describe("the Excel colour rule", () => {
  it.each([16, 36, 216])("agrees with the Sheets rule for %i labels", (n) => {
    const labels = many(n - SEED_LABELS.length);
    const specs = ruleSpecs(labels, SEED_CATEGORIES);
    const names = labels.map((l) => l.label);
    const cells = [
      "",
      " ",
      ",",
      "nonsense",
      "Applied, nonsense",
      "nonsense, Applied",
      "Applied; Offer",
      "Applied\nOffer\r\n",
      "offer,  ,",
      ...names,
      ...names.map((l, i) => `${names[(i * 7) % names.length]}, ${l}`),
      ...names.map((l) => `  ${l.toUpperCase()} ,`),
    ];
    for (const spec of specs)
      for (const cell of cells)
        expect(matchesExcelRule(cell, spec), `${spec.category}: ${cell}`).toBe(
          matchesSpec(cell, spec),
        );
  });

  it("stays inside Excel's limits", () => {
    for (const spec of ruleSpecs(many(200), SEED_CATEGORIES)) {
      const formula = excelRuleFormula(spec, "D");
      expect(formula.length).toBeLessThan(8192);
      expect(formula.startsWith('AND(N("stillhunt:v1")=0,ROW()>1,')).toBe(true);
      for (const l of literals(formula)) expect(l.length).toBeLessThan(256);
    }
  });

  it("writes the labels as one list, cut at label borders", () => {
    const spec: RuleSpec = {
      kind: "category",
      category: "Offer",
      labels: ["Offer", "Accepted"],
      color: "#B6D7A8",
    };
    const formula = excelRuleFormula(spec, "D");
    expect(formula).toContain('",offer,accepted,"');
    expect(formula).toContain("$D1,CHAR(13)");
    const long = excelRuleFormula(
      { ...spec, labels: ["a".repeat(150), "b".repeat(150), "c".repeat(201)] },
      "D",
    );
    expect(long).toContain(`",${"a".repeat(150)},"&"${"b".repeat(150)},"`);
    expect(long).not.toContain("ccc");
  });

  it("drops labels from the end of a formula that is too long", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const labels = Array.from({ length: 80 }, (_, i) =>
      `${i}`.padEnd(150, "x"),
    );
    const formula = excelRuleFormula(
      { kind: "category", category: "Offer", labels, color: "#000000" },
      "D",
    );
    expect(formula.length).toBeLessThanOrEqual(8192);
    expect(formula).toContain(",0xxx");
    expect(formula).not.toContain(",79xx");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
