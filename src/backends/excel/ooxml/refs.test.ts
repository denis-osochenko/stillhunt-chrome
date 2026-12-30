import { describe, expect, it } from "vitest";
import {
  formatRange,
  mapFormula,
  parseCell,
  parseRange,
  parseSqref,
  quoteSheet,
  shiftFormula,
  type FormulaRef,
} from "./refs";

function refs(formula: string): FormulaRef[] {
  const out: FormulaRef[] = [];
  mapFormula(formula, (r) => {
    out.push(r);
    return null;
  });
  return out;
}
const names = (formula: string): string[] =>
  refs(formula).map((r) => `${r.sheet ?? ""}:${r.r1}-${r.r2}`);

describe("cell and range references", () => {
  it("parses cells, ranges, whole columns and whole rows", () => {
    expect(parseCell("$C$5")).toEqual({ row: 5, col: 2 });
    expect(parseCell("XFE1")).toBeNull();
    expect(parseCell("A0")).toBeNull();
    expect(parseRange("B3:A1")).toEqual({ r1: 1, c1: 0, r2: 3, c2: 1 });
    expect(parseRange("A:B")).toMatchObject({ r1: 1, r2: 1_048_576, c2: 1 });
    expect(parseRange("2:4")).toMatchObject({ r1: 2, r2: 4, c1: 0 });
    expect(parseRange("nope")).toBeNull();
    expect(parseSqref(" A1  B2:C3 ").map(formatRange)).toEqual(["A1", "B2:C3"]);
  });

  it("quotes sheet names that need it", () => {
    expect(quoteSheet("Statuses")).toBe("Statuses");
    expect(quoteSheet("Bob's jobs")).toBe("'Bob''s jobs'");
    expect(quoteSheet("Q1")).toBe("'Q1'");
  });
});

describe("mapFormula", () => {
  it("finds references with their sheets", () => {
    expect(names("A5+Tracker!$B$6:C7&'My ''x'' tab'!D8")).toEqual([
      ":5-5",
      "Tracker:6-7",
      "My 'x' tab:8-8",
    ]);
    expect(names("SUM(2:10)")).toEqual([":2-10"]);
    expect(refs("SUM(Jan:Mar!A2)")[0]).toMatchObject({
      sheet: "Jan",
      lastSheet: "Mar",
    });
  });

  it("leaves alone what only looks like a reference", () => {
    for (const f of [
      'LOG10(1)&"A5"',
      "Table1[[#This Row],[A5]]",
      "Table1[A5 'x]",
      "[1]Sheet1!A5",
      "'[Book 1.xlsx]S'!A5",
      "rate_A5",
      "x.A5",
      "#REF!",
      "Tracker!#REF!",
      "SUM(A:A)",
      "1E5+2.5",
      "A5B",
      "ABCD5",
    ])
      expect(names(f), f).toEqual([]);
    expect(names("[1]S!A1+A7")).toEqual([":7-7"]);
  });

  it("marks references joined to something else by a colon", () => {
    expect(refs("A2:INDEX(A:A,5)")[0]?.openEnded).toBe(true);
    expect(refs("Tracker!A2:Tracker!A9").every((r) => r.openEnded)).toBe(true);
    expect(refs("A2:A5")[0]?.openEnded).toBe(false);
  });

  it("writes new rows and keeps everything else as written", () => {
    const plus = (f: string): string =>
      mapFormula(f, (r) => ({ r1: r.r1 + 1, r2: r.r2 + 2 }));
    expect(plus('IF($A$5="A5",Tracker!b2:$C3,A:A)')).toBe(
      'IF($A$6="A5",Tracker!b3:$C5,A:A)',
    );
    expect(plus("A10:A2")).toBe("A12:A3");
    expect(plus("'a1 b2'!C3")).toBe("'a1 b2'!C4");
  });
});

describe("shiftFormula", () => {
  it("moves the relative parts only", () => {
    expect(shiftFormula('A1+$B1+C$1+$D$1&"A1"', 2, 1)).toBe(
      'B3+$B3+D$1+$D$1&"A1"',
    );
    expect(shiftFormula("SUM(A:B,1:2,$3:$3,T!A1:B2)", 1, 1)).toBe(
      "SUM(B:C,2:3,$3:$3,T!B2:C3)",
    );
    expect(shiftFormula("A1", 0, 0)).toBe("A1");
  });
});
