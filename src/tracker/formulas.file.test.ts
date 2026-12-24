import { describe, expect, it } from "vitest";
import { evaluate } from "@@/test/helpers/formula-eval";
import { SEED_CATEGORIES } from "./categories";
import { formattingVersion, ruleSpecs, type RuleSpec } from "./colors";
import {
  fileRuleFormula,
  isOurFormula,
  matchesSpec,
  ruleFormula,
} from "./formulas";
import { SEED_LABELS } from "./labels";
import type { LabelDef } from "./types";

const EXTRA: LabelDef[] = Array.from({ length: 60 }, (_, i) => ({
  label: `Custom step number ${i}`,
  category: "In progress",
}));
const QUOTED: LabelDef[] = [
  { label: 'The "big" one', category: "Offer" },
  { label: "  Phone   Chat ", category: "In progress" },
];
const SETS: [string, LabelDef[]][] = [
  ["seeded", [...SEED_LABELS]],
  ["extra", [...SEED_LABELS, ...EXTRA]],
  ["quoted", [...SEED_LABELS, ...QUOTED]],
  ["none", []],
  ["no categories", [{ label: "Loose", category: "" }]],
];

const CELLS = [
  "",
  "   ",
  ",",
  ";;",
  "Applied",
  "APPLIED ",
  "Saved, Applied",
  "Saved; Applied",
  "Saved\nTech interview",
  "Saved\r\nOffer",
  "Offer,",
  "Offer, ,",
  "Applied,,,,,,,,,Rejected",
  "Tech    interview",
  "Applied ,Phone Chat",
  'Saved, The "big" one',
  "Custom step number 7",
  "Custom step number",
  "something else",
  "Offer, something else",
  "Loose",
  "Applied, Saved",
  "App",
  "Saved Applied",
];

const length = (literal: string) => literal.slice(1, -1).length;

describe("fileRuleFormula", () => {
  it.each(SETS)("%s labels: stays within Excel's limits", (_, labels) => {
    for (const spec of ruleSpecs(labels, SEED_CATEGORIES))
      for (const f of fileRuleFormula(spec, "D")) {
        expect(f.length).toBeLessThanOrEqual(8192);
        for (const s of f.match(/"(?:[^"]|"")*"/g) ?? [])
          expect(length(s)).toBeLessThanOrEqual(255);
        expect(f).not.toContain("{");
        expect(isOurFormula(f)).toBe(true);
        expect(isOurFormula(`=${f}`)).toBe(true);
      }
  });

  it.each(SETS)("%s labels: colours the same cells as matchesSpec", (_, ls) => {
    for (const spec of ruleSpecs(ls, SEED_CATEGORIES)) {
      const formulas = fileRuleFormula(spec, "D");
      for (const cell of CELLS) {
        const coloured = formulas.some((f) => evaluate(f, cell) === true);
        expect([spec.category, cell, coloured]).toEqual([
          spec.category,
          cell,
          matchesSpec(cell, spec),
        ]);
      }
      expect(formulas.some((f) => evaluate(f, "Applied", 1) === true)).toBe(
        false,
      );
    }
  });

  it("splits labels that do not fit over several rules", () => {
    const many: RuleSpec = {
      kind: "category",
      category: "In progress",
      color: "#FFFFFF",
      labels: Array.from({ length: 700 }, (_, i) => `A long label number ${i}`),
      fallback: { known: ["x"] },
    };
    const formulas = fileRuleFormula(many, "D");
    expect(formulas.length).toBeGreaterThan(1);
    for (const f of formulas) expect(f.length).toBeLessThanOrEqual(8192);
    for (const cell of ["A long label number 699", "x", "other", ""])
      expect(formulas.some((f) => evaluate(f, cell) === true)).toBe(
        matchesSpec(cell, many),
      );
  });

  it("is shorter than the Sheets form of the seeded In progress rule", () => {
    const spec = ruleSpecs(SEED_LABELS, SEED_CATEGORIES).find(
      (s) => s.category === "In progress",
    ) as RuleSpec;
    expect(fileRuleFormula(spec, "D")[0]?.length).toBeLessThan(
      ruleFormula(spec, "D").length,
    );
  });

  it("has its own formatting version, and leaves the Sheets one alone", () => {
    const args = [SEED_LABELS, 3, SEED_CATEGORIES, 8] as const;
    expect(formattingVersion(...args, "file1")).not.toBe(
      formattingVersion(...args),
    );
  });
});
