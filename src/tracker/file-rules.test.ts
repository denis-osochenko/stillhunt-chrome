import { describe, expect, it } from "vitest";
import { evaluate } from "@@/test/helpers/excel-formula";
import { SEED_CATEGORIES } from "./categories";
import { ruleSpecs, type RuleSpec } from "./colors";
import { fileRuleFormulas } from "./file-rules";
import { isOurFormula, matchesSpec, ruleFormula } from "./formulas";
import { SEED_LABELS } from "./labels";
import type { LabelDef } from "./types";

const COLOURED = SEED_CATEGORIES.map((c) => ({
  ...c,
  color: c.color ?? "#ABCDEF",
}));
const SPECS = ruleSpecs(SEED_LABELS, COLOURED);
const CELLS = [
  "",
  " ",
  ",",
  ", ;",
  "Saved",
  "saved ",
  "SAVED",
  "Saved, Applied",
  "Saved,Applied,",
  "Saved; Applied ;",
  "Saved\nApplied\r\nHR screening",
  "Applied, Something else",
  "Something else, Applied",
  "Recruiter  screen",
  "Tech interview,,",
  "Offer declined",
  "declined",
  "Offer, Offer declined",
  "No response,\t",
  "Not saved",
  "ed",
  '"Saved"',
  "Applied, , ,",
  "x".repeat(250),
  `${"Applied, ".repeat(3000)}Rejected`,
];
/** Whether any of the formulas colours the row. */
const colours = (formulas: string[], cell: string, row = 2): boolean =>
  formulas.some((f) => evaluate(f, cell, row) === true);
const texts = (f: string): string[] =>
  [...f.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1] as string);

const spec = (labels: string[], known?: string[]): RuleSpec => ({
  kind: "category",
  category: "X",
  labels,
  color: "#FFFFFF",
  ...(known ? { fallback: { known } } : {}),
});

describe("fileRuleFormulas", () => {
  it("means the same as the rules of Google Sheets, for every seed rule and cell", () => {
    expect(SPECS).toHaveLength(5);
    for (const s of SPECS) {
      const formulas = fileRuleFormulas(s, "D");
      expect(formulas).toHaveLength(1);
      expect(formulas.every(isOurFormula)).toBe(true);
      for (const cell of CELLS)
        expect([
          s.category,
          cell.slice(0, 40),
          colours(formulas, cell),
        ]).toEqual([s.category, cell.slice(0, 40), matchesSpec(cell, s)]);
    }
  });

  it("agrees for names with quotes, odd spaces and other scripts", () => {
    const s = spec(['The "one"', "Phone  screen", "Собеседование", "a_b"]);
    for (const cell of [
      'the "ONE"',
      "phone screen",
      "x, СОБЕСЕДОВАНИЕ",
      "a_b",
      "one",
      "Phone",
    ])
      expect(colours(fileRuleFormulas(s, "AB"), cell)).toBe(
        matchesSpec(cell, s),
      );
  });

  it("never colours the header row", () => {
    expect(colours(fileRuleFormulas(spec(["Status"]), "D"), "Status", 1)).toBe(
      false,
    );
  });

  it("no labels and nothing known colours any label; no fallback either: no rule", () => {
    const any = fileRuleFormulas(spec([], []), "D");
    expect([colours(any, "x"), colours(any, " ,")]).toEqual([true, false]);
    expect(fileRuleFormulas(spec([]), "D")).toEqual([]);
  });

  it("leaves out labels no cell can end with", () => {
    expect(fileRuleFormulas(spec(["a,b", "c;d", "e\nf"]), "D")).toEqual([]);
    expect(fileRuleFormulas(spec(["y".repeat(201)]), "D")).toEqual([]);
    // Such a name can come from the sheet, and no formula in a file can hold it.
    expect(fileRuleFormulas(spec(["Phone\u0002 chat"]), "D")).toEqual([]);
    const long = "z".repeat(200);
    expect(colours(fileRuleFormulas(spec([long]), "D"), `a, ${long}`)).toBe(
      true,
    );
  });

  const many = (n: number): LabelDef[] =>
    Array.from({ length: n }, (_, i) => ({
      label: `Stage "${i}" of a long process`,
      category: "In progress",
    }));

  it.each([
    [16, 1],
    [60, 1],
    [200, 2],
  ])("%d labels fit Excel's limits", (n, least) => {
    const [s] = ruleSpecs(many(n), COLOURED) as [RuleSpec];
    const formulas = fileRuleFormulas(s, "D");
    expect(formulas.length).toBeGreaterThanOrEqual(least);
    for (const f of formulas) {
      expect(f.length).toBeLessThanOrEqual(8000);
      expect(Math.max(...texts(f).map((t) => t.length))).toBeLessThan(255);
      expect(isOurFormula(f)).toBe(true);
    }
    for (const i of [0, 1, n - 1])
      expect(colours(formulas, `Applied, Stage "${i}" of a long process`)).toBe(
        true,
      );
  });

  it("is short for the seed, where the Sheets formula is not", () => {
    const s = SPECS.find((x) => x.fallback) as RuleSpec;
    expect(fileRuleFormulas(s, "D")[0]?.length).toBeLessThan(1500);
    expect(ruleFormula(s, "D").length).toBeGreaterThan(5000);
  });

  it("a fallback that is too long alone is left out, the labels stay", () => {
    const known = many(400).map((l) => l.label);
    const formulas = fileRuleFormulas(spec(["Mine"], known), "D");
    expect(formulas).toHaveLength(1);
    expect(colours(formulas, "Mine")).toBe(true);
    expect(colours(formulas, "Other")).toBe(false);
  });

  it("does not cut a character of two halves", () => {
    const f = fileRuleFormulas(spec([`a${"😀".repeat(90)}`]), "D")[0] ?? "";
    for (const t of texts(f))
      expect(t).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
  });
});
