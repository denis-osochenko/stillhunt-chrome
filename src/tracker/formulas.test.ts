import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES as C } from "./categories";
import { ruleSpecs, type RuleSpec } from "./colors";
import { SEED_LABELS as P, categoryOf } from "./labels";
import type { LabelDef } from "./types";
import {
  argSeparator,
  columnLetter,
  isOurFormula,
  localizeFormula,
  matchesSpec,
  compactRuleFormula,
  ruleFormula,
} from "./formulas";
import { evaluate, stringLiterals } from "@@/test/helpers/formula-eval";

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
  const PREFIX = 'AND(N("stillhunt:v1")=0,ROW()>1,';
  const spec = (
    labels: string[],
    fallback?: RuleSpec["fallback"],
  ): RuleSpec => ({
    kind: "category",
    category: "Closed",
    labels,
    color: "#000000",
    ...(fallback ? { fallback } : {}),
  });
  const cellIs = (f: string, cell: string): boolean =>
    evaluate(f, { row: 2, cells: { E1: cell } }) === true;
  const CASES = [
    ...P.map((l) => l.label),
    'He said "hi"',
    "R&D  round",
    "Nope",
    "",
    "Applied, HR screening",
    "Applied;Rejected",
    "a\nSaved",
    "Applied,",
    ",Saved,,",
    "  saved  ",
  ];

  it("keeps the prefix of ruleFormula", () => {
    expect(compactRuleFormula(spec(["saved"]), "E").startsWith(PREFIX)).toBe(
      true,
    );
  });

  it("decides like matchesSpec for every seed category, with odd labels and a fallback", () => {
    for (const base of ruleSpecs(P, C)) {
      const odd = {
        ...base,
        labels: [...base.labels, 'He said "hi"', "R&D round"],
      };
      for (const s of [
        base,
        odd,
        { ...odd, fallback: { known: ["Saved", "R&D round"] } },
      ]) {
        for (const cell of CASES) {
          expect(
            cellIs(compactRuleFormula(s, "E"), cell),
            `${s.category} ${JSON.stringify(cell)}`,
          ).toBe(matchesSpec(cell, s));
        }
      }
    }
  });

  it("fits 120 labels of 60 characters in under 8192 characters, one FIND, literals at most 255", () => {
    const labels = Array.from({ length: 120 }, (_, i) =>
      String(i).padStart(3, "0").padEnd(60, "x"),
    );
    const f = compactRuleFormula(spec(labels), "E");
    expect(f.length).toBeLessThan(8192);
    expect(f.split("FIND(").length - 1).toBe(1);
    for (const lit of stringLiterals(f))
      expect(lit.raw.length).toBeLessThanOrEqual(255);
    expect(cellIs(f, labels[119] as string)).toBe(true);
    expect(cellIs(f, labels[0] as string)).toBe(true);
    expect(cellIs(f, "nope")).toBe(false);
  });

  it("never splits a doubled quote across literals", () => {
    const labels = Array.from({ length: 40 }, (_, i) =>
      `q${i}"`.padEnd(40, '"'),
    );
    const f = compactRuleFormula(spec(labels), "E");
    for (const lit of stringLiterals(f)) {
      expect(lit.raw.length).toBeLessThanOrEqual(255);
      expect(lit.raw).not.toMatch(/(^|[^"])"("")*$/);
    }
    expect(cellIs(f, labels[39] as string)).toBe(true);
  });

  it("leaves out a label longer than 200 characters", () => {
    const long = "x".repeat(201);
    const ok = "y".repeat(200);
    expect(compactRuleFormula(spec([long]), "E")).toBe(`${PREFIX}ROW()<1)`);
    const f = compactRuleFormula(spec([long, ok]), "E");
    expect(cellIs(f, ok)).toBe(true);
    expect(cellIs(f, long)).toBe(false);
  });

  it("with no labels and no fallback never matches", () => {
    expect(compactRuleFormula(spec([]), "E")).toBe(`${PREFIX}ROW()<1)`);
  });

  it("a fallback with no known labels matches any non-empty last label", () => {
    const f = compactRuleFormula(spec([], { known: [] }), "E");
    expect(cellIs(f, "Applied")).toBe(true);
    expect(cellIs(f, "")).toBe(false);
    expect(cellIs(f, "  ")).toBe(false);
  });
});
