import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  isDynamicRange,
  refsOf,
  renderRef,
  rewriteRefs,
  rowsOf,
  tokenize,
  translateFormula,
  withRows,
} from "./formula";

const found = (formula: string) => refsOf(formula).map(renderRef);

describe("formula", () => {
  it.each([
    ['CONCAT("A1 and Tracker!B2", "say ""C3""")', []],
    ["'Bob''s'!A1+1", ["'Bob''s'!A1"]],
    ["LOG10(1)+ATAN2(1,2)", []],
    ["SUM(Sheet1:Sheet3!A1)", ["Sheet1:Sheet3!A1"]],
    ["[1]Tracker!A1", ["[1]Tracker!A1"]],
    ["Table1[Company]+[@Title]+Jobs[[#This Row],[A1]]", []],
    ["COUNTIF(Tracker!$D$2:$D$6,D2)", ["Tracker!$D$2:$D$6", "D2"]],
    ["SUM(A:A)+SUM($2:5)+SUM(B:$D)", ["A:A", "$2:5", "B:$D"]],
    ["XYZ2024+_A1+A1B+total.A1", []],
    ["IF(A1<>#REF!,TRUE,{1,2;3,4})+Tracker!#REF!", ["A1"]],
    ["Tracker!Companies+1.5E3", []],
    ["Відгуки!B2 & 'My Sheet'!C3:D4", ["Відгуки!B2", "'My Sheet'!C3:D4"]],
    ["Tracker!A2:Tracker!A6", ["Tracker!A2:A6"]],
  ])("%s", (formula, refs) => {
    expect(found(formula)).toEqual(refs);
    expect(
      tokenize(formula)
        .map((t) => t.text)
        .join(""),
    ).toBe(formula);
  });

  it("reads sheets, 3-D spans and other workbooks", () => {
    expect(refsOf("'Bob''s'!A1")[0]).toMatchObject({ sheet: "Bob's" });
    expect(refsOf("'A:C'!A1")[0]).toMatchObject({ sheet: "A", sheetEnd: "C" });
    expect(refsOf("'[2]x'!A1")[0]?.external).toBe(true);
    expect(refsOf("!A1")[0]?.external).toBe(true);
  });

  it("gives the rows of a reference and replaces them", () => {
    const first = (f: string) => must(refsOf(f)[0]);
    const rows = (f: string) => rowsOf(first(f));
    expect(rows("B7:A3")).toEqual({ from: 3, to: 7 });
    expect(rows("C:C")).toBeNull();
    expect(renderRef(withRows(first("A$9:B2"), { from: 3, to: 10 }))).toBe(
      "A$10:B3",
    );
    expect(renderRef(withRows(first("C:C"), { from: 3, to: 10 }))).toBe("C:C");
  });

  it("rewrites only the references that change", () => {
    expect(
      rewriteRefs('SUM( a1, b2 ) & "a1"', (r) =>
        r.from.row === 1 ? { ...r, from: { ...r.from, row: 5 } } : r,
      ),
    ).toBe('SUM( A5, b2 ) & "a1"');
  });

  it("translates a shared formula: relative parts move, absolute ones stay", () => {
    expect(translateFormula("A2+$B2+C$2+$D$2+SUM(E:E)", 3, 1)).toBe(
      "B5+$B5+D$2+$D$2+SUM(F:F)",
    );
    expect(translateFormula("A1", -1, 0)).toBe("#REF!");
    expect(translateFormula("A1:B2", 0, -1)).toBe("#REF!");
  });

  it.each([
    ["SUM(A2:INDEX(B:B,3))", true],
    ["SUM(OFFSET(A1,1,0):A9)", true],
    ["SUM(A2 : Last)", true],
    ["SUM(A2:A9)", false],
    ["IF(A1,B1)", false],
  ])("%s has a computed range: %s", (formula, dynamic) => {
    const tokens = tokenize(formula);
    expect(
      tokens.some((t, i) => t.type === "ref" && isDynamicRange(tokens, i)),
    ).toBe(dynamic);
  });
});
