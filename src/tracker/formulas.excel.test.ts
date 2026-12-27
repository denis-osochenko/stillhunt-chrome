import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "./categories";
import { ruleSpecs, type RuleSpec } from "./colors";
import { excelRuleFormula, isOurFormula, matchesSpec } from "./formulas";
import { SEED_LABELS } from "./labels";

type Value = string | number | boolean;

/** Works out the few functions our rules use, the way Excel does. `$D1` is the status, the row is 2. */
function evaluate(formula: string, status: string): Value {
  const tokens = [
    ...formula.matchAll(/"(?:[^"]|"")*"|\$D1|[A-Z]+|\d+|<>|[(),&=<>]/g),
  ].map((m) => m[0]);
  let at = 0;
  const take = (): string => tokens[at++] ?? "";
  const call: Record<string, (...a: Value[]) => Value> = {
    AND: (...a) => a.every(Boolean),
    OR: (...a) => a.some(Boolean),
    NOT: (a) => !a,
    ROW: () => 2,
    N: (a) => (typeof a === "number" ? a : 0),
    CHAR: (a) => String.fromCharCode(Number(a)),
    LOWER: (a) => String(a).toLowerCase(),
    REPT: (a, n) => String(a).repeat(Number(n)),
    RIGHT: (a, n) => String(a).slice(-Number(n)),
    TRIM: (a) => String(a).replace(/ +/g, " ").replace(/^ | $/g, ""),
    SUBSTITUTE: (a, b, c) => String(a).replaceAll(String(b), String(c)),
    FIND: (a, b) => String(b).indexOf(String(a)) + 1,
    ISNUMBER: (a) => a !== 0, // FIND gives an error, not 0
  };
  function one(): Value {
    const t = take();
    if (t.startsWith('"')) return t.slice(1, -1).replaceAll('""', '"');
    if (t === "$D1") return status;
    if (/^\d/.test(t)) return Number(t);
    take(); // (
    const args: Value[] = [];
    while (tokens[at] !== ")") {
      args.push(compared());
      if (tokens[at] === ",") take();
    }
    take();
    return call[t]?.(...args) ?? Number.NaN;
  }
  function joined(): Value {
    let v = one();
    while (tokens[at] === "&") {
      take();
      v = `${v}${one()}`;
      expect(v.length).toBeLessThanOrEqual(32_767);
    }
    return v;
  }
  function compared(): Value {
    const a = joined();
    const op = tokens[at];
    if (op === undefined || !["=", "<>", "<", ">"].includes(op)) return a;
    take();
    const b = joined();
    return op === "="
      ? a === b
      : op === "<>"
        ? a !== b
        : op === "<"
          ? a < b
          : a > b;
  }
  return compared();
}

const specs = ruleSpecs(SEED_LABELS, SEED_CATEGORIES);
const many: RuleSpec = {
  kind: "category",
  category: "In progress",
  labels: Array.from({ length: 60 }, (_, i) => `Round ${i} "talk"`),
  color: "#D9EAD3",
  fallback: { known: ["Saved", "Round 1"] },
};
const cells = [
  "",
  " ",
  ",",
  ...SEED_LABELS.map((l) => l.label),
  "applied, OFFER",
  "Offer, Rejected",
  "Applied;Offer ;",
  "Saved\nTech  interview",
  "Applied,,Offer,,,",
  "Offer declined",
  "Homework",
  'Round 7 "talk"',
  "Saved, Round 1",
  Array.from({ length: 200 }, () => "a").join(",") + ", Offer",
  "x".repeat(149),
];

describe("excelRuleFormula", () => {
  it.each([...specs, many].map((s) => [s.category, s] as const))(
    "colours the same cells as the Google formula: %s",
    (_, spec) => {
      const formula = excelRuleFormula(spec, "D") as string;
      expect(isOurFormula(formula)).toBe(true);
      for (const cell of cells)
        expect(evaluate(formula, cell), JSON.stringify(cell)).toBe(
          matchesSpec(cell, spec),
        );
    },
  );

  it("matches nothing without labels or fallback, and every status when no label is known", () => {
    const bare = { ...many, labels: [], fallback: { known: [] } };
    expect(evaluate(excelRuleFormula(bare, "D") as string, "x")).toBe(true);
    expect(evaluate(excelRuleFormula(bare, "D") as string, "")).toBe(false);
    const none = excelRuleFormula(
      { kind: "category", category: "a", labels: [], color: "#000000" },
      "D",
    );
    expect(evaluate(none as string, "x")).toBe(false);
  });

  it("stays within Excel's limits with a hundred labels, and gives up beyond them", () => {
    const labels = (n: number) =>
      Array.from({ length: n }, (_, i) => `Interview stage ${i}`);
    const spec = (n: number): RuleSpec => ({
      ...many,
      labels: labels(n),
      fallback: { known: labels(n) },
    });
    const formula = excelRuleFormula(spec(100), "D") as string;
    expect(formula.length).toBeLessThan(8192);
    for (const [text] of formula.matchAll(/"(?:[^"]|"")*"/g))
      expect(text.length).toBeLessThanOrEqual(257);
    expect(excelRuleFormula(spec(999), "D")).toBeNull();
  });
});
