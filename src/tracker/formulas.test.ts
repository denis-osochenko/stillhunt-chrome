import { describe, expect, it } from "vitest";
import { evaluate } from "@@/test/helpers/formula-eval";
import { SEED_CATEGORIES as C } from "./categories";
import { ruleSpecs, type RuleSpec } from "./colors";
import { SEED_LABELS as P, categoryOf } from "./labels";
import type { LabelDef } from "./types";
import {
  argSeparator,
  columnLetter,
  compactRuleFormula,
  isOurFormula,
  localizeFormula,
  matchesSpec,
  ruleFormula,
} from "./formulas";

const INNER = `","&SUBSTITUTE(SUBSTITUTE(LOWER(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE($E1,CHAR(13),""),CHAR(10),","),";",","))),", ",",")," ,",",")&","`;
const NORM = `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${INNER},",,",","),",,",","),",,",",")`;
const specsP = ruleSpecs(P, C);

describe("ruleFormula", () => {
  it("builds the last-label form with literal lengths", () => {
    expect(ruleFormula(specsP[0] as RuleSpec, "E")).toBe(
      `AND(N("stillhunt:v1")=0,ROW()>1,OR(RIGHT(${NORM},7)=",offer,",RIGHT(${NORM},10)=",accepted,"))`,
    );
  });
  it("escapes quotes, keeps other characters", () => {
    const s: RuleSpec = {
      kind: "category",
      category: "Closed",
      labels: ['Say "hi"'],
      color: "#FF0000",
    };
    expect(ruleFormula(s, "E")).toContain('=",say ""hi"","');
    expect(ruleFormula({ ...s, labels: ["C++ (2nd)"] }, "E")).toContain(
      '=",c++ (2nd),"',
    );
  });
  it("empty label list never matches", () => {
    const s: RuleSpec = {
      kind: "category",
      category: "Closed",
      labels: [],
      color: "#000000",
    };
    expect(ruleFormula(s, "E")).toBe(
      'AND(N("stillhunt:v1")=0,ROW()>1,ROW()<1)',
    );
  });
});

describe("ruleFormula fallback", () => {
  const base: RuleSpec = {
    kind: "category",
    category: "In progress",
    labels: ["Tech interview"],
    color: "#D9EAD3",
  };
  const head = 'AND(N("stillhunt:v1")=0,ROW()>1,';
  const own = `OR(RIGHT(${NORM},16)=",tech interview,")`;
  const notKnown = `NOT(OR(RIGHT(${NORM},7)=",offer,"))`;
  const some = `AND(${NORM}<>",",`;
  it('own labels plus unknown: OR(own,AND(norm<>",",NOT(known)))', () => {
    const f = ruleFormula({ ...base, fallback: { known: ["Offer"] } }, "E");
    expect(f).toBe(`${head}OR(${own},${some}${notKnown})))`);
  });
  it("no own labels drops the first branch", () => {
    const f = ruleFormula(
      { ...base, labels: [], fallback: { known: ["Offer"] } },
      "E",
    );
    expect(f).toBe(`${head}${some}${notKnown}))`);
  });
  it('no own and no known labels is just norm<>","', () => {
    const f = ruleFormula(
      { ...base, labels: [], fallback: { known: [] } },
      "E",
    );
    expect(f).toBe(`${head}${NORM}<>",")`);
  });
  it("survives localizeFormula with string literals intact", () => {
    const f = ruleFormula({ ...base, fallback: { known: ["Offer"] } }, "E");
    const l = localizeFormula(f, ";");
    expect(l).toContain(`<>",";NOT(`);
    expect(l).toContain('=",offer,"');
    expect(l.replace(/"[^"]*"/g, "")).not.toContain(",");
  });
});

describe("columnLetter", () => {
  it("maps indexes", () => {
    expect([0, 25, 26, 701, 702].map(columnLetter)).toEqual([
      "A",
      "Z",
      "AA",
      "ZZ",
      "AAA",
    ]);
  });
});

describe("isOurFormula", () => {
  it("recognizes generated formulas only", () => {
    const f = ruleFormula(specsP[0] as RuleSpec, "E");
    expect(isOurFormula(f)).toBe(true);
    expect(isOurFormula("=" + f)).toBe(true);
    expect(isOurFormula('=$E1="Rejected"')).toBe(false);
  });
});

describe("argSeparator", () => {
  it("is ';' for comma-decimal locales, ',' otherwise", () => {
    expect(argSeparator("uk_UA")).toBe(";");
    expect(argSeparator("en_US")).toBe(",");
  });

  it("falls back to ',' for a missing or unknown locale", () => {
    expect(argSeparator(undefined)).toBe(",");
    expect(argSeparator("")).toBe(",");
    expect(argSeparator("not a locale!")).toBe(",");
  });
});

describe("localizeFormula", () => {
  it("keeps ',' formulas unchanged", () => {
    const f = '=AND(A1,"a,b")';
    expect(localizeFormula(f, ",")).toBe(f);
  });

  it("treats a doubled quote as an escaped quote inside the literal", () => {
    expect(localizeFormula('=OR(A1="a"",b",B1)', ";")).toBe(
      '=OR(A1="a"",b";B1)',
    );
  });

  it("a localized generated formula is still recognized as ours", () => {
    const f = localizeFormula(
      "=" + ruleFormula(specsP[0] as RuleSpec, "E"),
      ";",
    );
    expect(f).toContain(";");
    expect(isOurFormula(f)).toBe(true);
  });
});

describe("formula semantics agree with the category oracle", () => {
  const L: LabelDef[] = [...P, { label: "Phone  screen", category: "Offer" }];
  const colors = C.map((c) =>
    c.name === "Saved"
      ? { ...c, color: "#111111" }
      : c.name === "Applied"
        ? { ...c, color: "#222222" }
        : c,
  );
  const specs = ruleSpecs(L, colors);
  // Independent of ruleSpecs/matchesSpec: the last label's category colour (fallback: In progress).
  const oracle = (chain: string[]): string | null => {
    const last = chain[chain.length - 1];
    if (last === undefined) return null;
    // An unknown last label is coloured as In progress.
    const cat = categoryOf(last, L) ?? "In progress";
    return colors.find((c) => c.name === cat)?.color ?? null;
  };
  const evaluate = (cell: string): string | null => {
    for (const s of specs) {
      if (matchesSpec(cell, s)) return s.color;
    }
    return null;
  };
  const cells = [
    "",
    "   ",
    "Saved",
    "Applied",
    "Applied , Rejected",
    "Rejected ,",
    "applied,  OFFER",
    "Offer declined",
    "Offer",
    "Tech interview",
    "Rejected, Tech interview",
    "Mystery label",
    "Applied, Mystery",
    "Offer, Withdrawn",
    "Applied,",
    "Applied, ",
    "Saved, ",
    "Offer,",
    ",",
    ", ",
    "Offer   declined",
    "Phone screen",
    "Phone   screen",
    "Applied;Rejected",
    "Applied\nRejected",
    "Applied\r\nRejected",
  ];
  it.each(cells)("cell %j", (cell) => {
    const chain = cell
      .replace(/\r/g, "")
      .split(/[,;\n]/)
      .map((x) => x.trim())
      .filter(Boolean);
    expect(evaluate(cell)).toBe(oracle(chain));
  });
});

describe("compactRuleFormula", () => {
  const CELLS = [
    "",
    "  ",
    ",",
    "Offer",
    "offer",
    "Saved, Applied",
    "Applied; Rejected",
    "Applied\nTech interview",
    "Offer,,",
    "Offer , Mystery",
    "Offers",
    "an offer",
    "Something new",
    "x".repeat(150),
  ];

  it("paints the same cells as the long form and the JS mirror", () => {
    for (const spec of specsP)
      for (const value of CELLS) {
        const cell = { row: 2, value };
        const want = matchesSpec(value, spec);
        expect(evaluate(ruleFormula(spec, "D"), cell), value).toBe(want);
        expect(evaluate(compactRuleFormula(spec, "D"), cell), value).toBe(want);
      }
  });

  it("never paints the header row", () => {
    const spec = specsP[0] as RuleSpec;
    expect(
      evaluate(compactRuleFormula(spec, "D"), { row: 1, value: "Offer" }),
    ).toBe(false);
  });

  it("finds a label with quotes in a list longer than one Excel literal", () => {
    const labels = Array.from({ length: 60 }, (_, i) => `Stage "${i}" 😀`);
    const spec: RuleSpec = {
      kind: "category",
      category: "In progress",
      labels,
      color: "#FF0000",
      fallback: { known: labels },
    };
    const formula = compactRuleFormula(spec, "D");
    for (const literal of formula.match(/"(?:[^"]|"")*"/g) ?? [])
      expect(literal.length).toBeLessThanOrEqual(257);
    for (const value of [...labels, "Other"])
      expect(evaluate(formula, { row: 5, value })).toBe(true);
    expect(evaluate(formula, { row: 5, value: "" })).toBe(false);
  });

  it("stays within Excel's 8192 characters with 100 labels, and is ours", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      label: `Interview stage number ${i}`,
      category: "In progress",
    }));
    for (const spec of ruleSpecs(many, C)) {
      expect(compactRuleFormula(spec, "D").length).toBeLessThan(8192);
      expect(isOurFormula(compactRuleFormula(spec, "D"))).toBe(true);
    }
  });

  it("without labels never matches", () => {
    const spec = { ...(specsP[0] as RuleSpec), labels: [] };
    expect(
      evaluate(compactRuleFormula(spec, "D"), { row: 2, value: "Offer" }),
    ).toBe(false);
  });
});
