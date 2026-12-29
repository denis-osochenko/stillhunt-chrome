import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { type RuleSpec, ruleSpecs } from "@/tracker/colors";
import { isOurFormula, MARKER, ruleFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import { excelRuleFormula } from "./rule-formula";

const names = (count: number, prefix = "Interview round ") =>
  Array.from({ length: count }, (_, i) => `${prefix}${i}`);

const spec = (labels: string[], known?: string[]): RuleSpec => ({
  kind: "category",
  category: "In progress",
  labels,
  color: "#D9EAD3",
  ...(known && { fallback: { known } }),
});

/** The string constants of a formula, unescaped. */
const constants = (formula: string) =>
  [...formula.matchAll(/"((?:[^"]|"")*)"/g)].map((m) =>
    (m[1] as string).replaceAll('""', '"'),
  );

describe("excelRuleFormula", () => {
  it("is the formula of every other backend while Excel takes it", () => {
    for (const s of ruleSpecs(SEED_LABELS, SEED_CATEGORIES))
      expect(excelRuleFormula(s, "D")).toBe(ruleFormula(s, "D"));
  });

  it("writes a long one in a short form with the same marker", () => {
    const s = spec(names(150), names(200, "Step "));
    expect(ruleFormula(s, "D").length).toBeGreaterThan(8000);
    const short = excelRuleFormula(s, "D");
    expect(short.length).toBeLessThanOrEqual(8192);
    expect(short.startsWith(`AND(${MARKER},ROW()>1,`)).toBe(true);
    expect(isOurFormula(short)).toBe(true);
    expect(short).toContain("ISNUMBER(FIND(");
    expect(short).toContain("ISERROR(FIND(");
    expect(short).toContain("$D1");
    for (const text of constants(short))
      expect(text.length).toBeLessThanOrEqual(255);
    const joined = constants(short).join("");
    expect(joined).toContain(",interview round 149,");
    expect(joined).toContain(",step 199,");
  });

  it("lists labels lowercased, spaces collapsed, quotes and emoji whole", () => {
    const odd = ['  Big   "Talk" ', ..."abcdefgh"].map(
      (l) => l + "😀".repeat(130),
    );
    const short = excelRuleFormula(spec([...odd, ...names(300)]), "AB");
    expect(short).toContain("$AB1");
    expect(short).not.toContain("ISERROR");
    for (const text of constants(short)) {
      expect(text.length).toBeLessThanOrEqual(255);
      // No half of a surrogate pair.
      expect(text).not.toMatch(/\p{Surrogate}/u);
    }
    expect(constants(short).join("")).toContain(',big "talk" 😀');
  });
});
