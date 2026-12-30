import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs, type RuleSpec } from "@/tracker/colors";
import { isOurFormula, matchesSpec, ruleFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import type { LabelDef } from "@/tracker/types";
import { evaluate } from "@@/test/helpers/formula";
import { must } from "@@/test/helpers/must";
import { excelRuleFormula } from "./rule-formula";

const extra = (count: number, category: string, name = "Extra stage") =>
  Array.from({ length: count }, (_, i): LabelDef => ({
    label: `${name} ${i + 1}`,
    category,
  }));
const specsOf = (...more: LabelDef[]): RuleSpec[] =>
  ruleSpecs([...SEED_LABELS, ...more], SEED_CATEGORIES);
const formula = (spec: RuleSpec): string => must(excelRuleFormula(spec, "D"));

const CELLS = [
  ...SEED_LABELS.map((l) => l.label),
  "",
  " ",
  ",",
  ", ;\n",
  "Mystery label",
  "Applied, Offer",
  "Offer; Rejected",
  "Offer\r\nTech interview",
  "Offer,,,,",
  " , Offer ,",
  "OFFER",
  "Off",
  "Offer declined by them",
  "Offer   declined",
  'Say "hi"',
  "Extra stage 1",
  "Extra stage 10",
  "Extra stage 11",
  "stage 1",
  `Applied, ${"x".repeat(300)} offer`,
  `${"Applied, ".repeat(400)}Offer`,
];

describe("excelRuleFormula", () => {
  it.each([
    ["the seed", specsOf()],
    [
      "more labels",
      specsOf(
        ...extra(10, "In progress"),
        { label: 'Say "hi"', category: "Closed" },
        { label: "  Offer   declined ", category: "Closed" },
        { label: "Чекаю 😀", category: "Applied" },
      ),
    ],
    ["no label known", [{ ...must(specsOf()[0]), fallback: { known: [] } }]],
  ])("colours the same cells as in a Google sheet: %s", (_, specs) => {
    for (const spec of specs)
      for (const cell of [...CELLS, "Applied, Чекаю 😀"]) {
        const wanted = matchesSpec(cell, spec);
        expect([cell, evaluate(formula(spec), cell)]).toEqual([cell, wanted]);
        expect([cell, evaluate(ruleFormula(spec, "D"), cell)]).toEqual([
          cell,
          wanted,
        ]);
      }
  });

  it("is ours, and leaves the header row alone", () => {
    const f = formula(must(specsOf()[0]));
    expect(isOurFormula(f)).toBe(true);
    expect(evaluate(f, "Offer", 1)).toBe(false);
    expect(evaluate(f, "Offer", 2)).toBe(true);
  });

  it("stays within Excel's limits with a hundred labels more", () => {
    const labels = extra(100, "In progress", 'A "long" name for a stage');
    for (const spec of specsOf(...labels, ...extra(60, "Closed"))) {
      const f = formula(spec);
      expect(f.length).toBeLessThanOrEqual(8192);
      for (const [s] of f.matchAll(/"(?:[^"]|"")*"/g))
        expect(s.length - 2).toBeLessThanOrEqual(255);
      for (const cell of ['A "long" name for a stage 77', "Extra stage 60"])
        expect(evaluate(f, cell)).toBe(matchesSpec(cell, spec));
    }
  });

  it("passes over a label that holds a separator: no last status is ever that", () => {
    const spec = {
      ...must(specsOf()[0]),
      labels: ["Ghosted,Closed", "", "a;b"],
    };
    expect(excelRuleFormula(spec, "D")).toBe(
      'AND(N("stillhunt:v1")=0,ROW()>1,ROW()<1)',
    );
  });

  it("is null when even the list is too long", () => {
    const spec = { ...must(specsOf()[0]), labels: ["x".repeat(9000)] };
    expect(excelRuleFormula(spec, "D")).toBeNull();
  });
});
