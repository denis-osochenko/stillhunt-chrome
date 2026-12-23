import { describe, expect, it } from "vitest";
import { mapRefs, shiftFormula, type FormulaRef } from "./formulas";

const refsIn = (formula: string): string[] => {
  const found: string[] = [];
  mapRefs(formula, (ref: FormulaRef) => {
    const ends = ref.ends
      .map((e) => `${e.col ?? "-"},${e.row ?? "-"}`)
      .join(":");
    found.push(`${ref.sheet ?? ""}!${ends}`);
    return null;
  });
  return found;
};

describe("mapRefs", () => {
  it.each<[string, string[]]>([
    ["A1+$B$2", ["!0,1", "!1,2"]],
    ["SUM(A2:B9)", ["!0,2:1,9"]],
    ["SUM(A:C)", ["!0,-:2,-"]],
    ["SUM(2:3)", ["!-,2:-,3"]],
    ["Tracker!A2", ["Tracker!0,2"]],
    ["'My ''old'' tab'!A2", ["My 'old' tab!0,2"]],
    ["Jan:Mar!A2", ["Jan:Mar!0,2"]],
    ["[1]Other!A2", ["[1]Other!0,2"]],
    ['"A1"&A2', ["!0,2"]],
    ["LOG10(A2)", ["!0,2"]],
    ["Table1[[#This Row],[A1]]+B2", ["!1,2"]],
    ["TRUE+Rate_2024+x.A1", []],
    ["ZZZZ1+A0", []],
  ])("finds the references of %s", (formula, expected) => {
    expect(refsIn(formula)).toEqual(expected);
  });

  it("says whether a range operator joins the reference to more", () => {
    const joined: boolean[] = [];
    mapRefs("A1:INDEX(B:B,2)+C3", (ref) => {
      joined.push(ref.joined);
      return null;
    });
    expect(joined).toEqual([true, false, false]);
  });

  it("rewrites in place, keeping the tab name and dollar signs", () => {
    const out = mapRefs("SUM('A b'!$A$2,\"A2\")", (ref) =>
      ref.ends.map((e) => ({ ...e, row: 7 })),
    );
    expect(out).toBe("SUM('A b'!$A$7,\"A2\")");
  });
});

describe("shiftFormula", () => {
  it("moves relative references only", () => {
    expect(shiftFormula("A1+$A$1+$A1+A$1", 2, 1)).toBe("B3+$A$1+$A3+B$1");
  });

  it("wraps around the edge of the sheet, as Excel does", () => {
    expect(shiftFormula("A1", -1, -1)).toBe("XFD1048576");
  });
});
