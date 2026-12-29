import { describe, expect, it } from "vitest";

import {
  MAX_ROW,
  coversSomeJobs,
  formatRange,
  moveSqref,
  parseRange,
  rewriteFormula,
  rewriteRuleFormula,
  shiftFormula,
  type RowMove,
} from "./refs";

/** Jobs are rows 2..6; `rows` lists where rows 2..6 go. */
function move(rows: number[], inserted = 0): RowMove {
  return {
    sheet: "Tracker",
    lastJob: 6,
    inserted,
    to: (row) =>
      row > 6 ? row + inserted : row < 2 ? row : (rows[row - 2] as number),
  };
}

const same = move([2, 3, 4, 5, 6]);
const swap = move([5, 3, 4, 2, 6]); // rows 2 and 5 change places
const insert = move([2, 3, 5, 6, 7], 1); // a new row 4
const both = move([6, 2, 4, 5, 7], 1); // a new row 3, row 2 moves down

type Case = [formula: string, home: string, expected: string | null];

function table(name: string, m: RowMove, cases: Case[]): void {
  describe(name, () => {
    it.each(cases)("%s in %s", (formula, home, expected) => {
      expect(rewriteFormula(formula, home, m)).toBe(expected);
    });
  });
}

describe("rewriteFormula", () => {
  table("single cells", swap, [
    ["B5", "Tracker", "B2"],
    ["$B$5+b$2+$b3", "Tracker", "$B$2+b$5+$b3"],
    ["B1+B7", "Tracker", "B1+B7"],
    ["Tracker!B5", "Other", "Tracker!B2"],
    ["TRACKER!B5", "Other", "TRACKER!B2"],
    ["'Tracker'!$B$5", "Other", "'Tracker'!$B$2"],
    ["B5", "tracker", "B2"],
    ["B5", "Other", "B5"],
    ["Other!B5", "Tracker", "Other!B5"],
    ["Other!B5+B5", "Tracker", "Other!B5+B2"],
    ["'My jobs'!$B$5+B5", "Tracker", "'My jobs'!$B$5+B2"],
    ["'It''s'!B5", "Tracker", "'It''s'!B5"],
    ["[1]Tracker!B5", "Tracker", "[1]Tracker!B5"],
    ["[1]Tracker!B2:B3", "Tracker", "[1]Tracker!B2:B3"],
    ["'[1]Tracker'!B5", "Tracker", "'[1]Tracker'!B5"],
    ["'C:\\x\\[a.xlsx]Tracker'!B5", "Tracker", "'C:\\x\\[a.xlsx]Tracker'!B5"],
    ["[1]One:Two!B5", "Tracker", "[1]One:Two!B5"],
    ["[1]!Total+B5", "Tracker", "[1]!Total+B2"],
    ["Tracker!#REF!+B5", "Tracker", "Tracker!#REF!+B2"],
    ["#REF!B5", "Tracker", "#REF!B5"],
    ['IF(B5="B5","a""B5",B2)', "Tracker", 'IF(B2="B5","a""B5",B5)'],
    ["(B2,B5) B5", "Tracker", "(B5,B2) B2"],
    ["@B5+-B2%", "Tracker", "@B2+-B5%"],
    ["A2#", "Tracker", "A5#"],
    ["{1,2;3,4}+B5", "Tracker", "{1,2;3,4}+B2"],
  ]);

  table("things that only look like cells", swap, [
    ["LOG10(100)+ATAN2(B5,1)", "Tracker", "LOG10(100)+ATAN2(B2,1)"],
    ["Rate2024x+Rate2024+XFE5", "Tracker", "Rate2024x+Rate2024+XFE5"],
    ["_xlpm.x5+A0+A1048577", "Tracker", "_xlpm.x5+A0+A1048577"],
    ["Table1[Salary]", "Tracker", "Table1[Salary]"],
    ["Table1[[#This Row],[B5]]", "Tracker", "Table1[[#This Row],[B5]]"],
    ["Table1['[B5']]+[@B5]", "Tracker", "Table1['[B5']]+[@B5]"],
    ["IF(TRUE,1E5,1.5E+5)", "Tracker", "IF(TRUE,1E5,1.5E+5)"],
    ["#REF!+#N/A+#DIV/0!", "Tracker", "#REF!+#N/A+#DIV/0!"],
    ["B5!A5", "Tracker", "B5!A5"],
    ["Вакансии!B5", "Tracker", "Вакансии!B5"],
  ]);

  table("ranges", both, [
    ["SUM(H2:H6)", "Tracker", "SUM(H2:H7)"],
    ["SUM($H$1:$H$6)", "Tracker", "SUM($H$1:$H$7)"],
    ["SUM(H6:H2)", "Tracker", "SUM(H7:H2)"],
    ["SUM(A2:C100)", "Tracker", "SUM(A2:C101)"],
    ["SUM(A2:A1048576)", "Tracker", "SUM(A2:A1048576)"],
    ["SUM(A1:A1048575)", "Tracker", "SUM(A1:A1048576)"],
    ["SUM(A1:C1)", "Tracker", "SUM(A1:C1)"],
    ["SUM(A7:A9)", "Tracker", "SUM(A8:A10)"],
    ["B5:B5", "Tracker", "B5:B5"],
    ["B2:D2", "Tracker", "B6:D6"],
    ["SUM(C:C)+SUM($A:B)", "Tracker", "SUM(C:C)+SUM($A:B)"],
    ["SUM(1:1)+SUM(2:2)", "Tracker", "SUM(1:1)+SUM(6:6)"],
    ["SUM($2:$9)", "Tracker", "SUM($2:$10)"],
    ["SUM(8:9)", "Tracker", "SUM(9:10)"],
    ["SUM(H2:H5)", "Tracker", null],
    ["SUM(H3:H6)", "Tracker", null],
    ["SUM(H1:H2)", "Tracker", null],
    ["SUM(H5:H9)", "Tracker", null],
    ["SUM(3:4)", "Tracker", null],
    ["SUM(Tracker!H2:H5)", "Other", null],
    ["SUM(H2:H5)", "Other", "SUM(H2:H5)"],
    [
      "_xlfn.XLOOKUP(B2,Tracker!A:A,Tracker!B:B)",
      "Tracker",
      "_xlfn.XLOOKUP(B6,Tracker!A:A,Tracker!B:B)",
    ],
  ]);

  table("what cannot be followed", swap, [
    ["A2:INDEX(A:A,5)", "Tracker", null],
    ["INDEX(A:A,2):A5", "Tracker", null],
    ["Tracker!A2:INDEX(Tracker!A:A,5)", "Other", null],
    ["A2:INDEX(A:A,5)", "Other", "A2:INDEX(A:A,5)"],
    ["A2:Total", "Tracker", null],
    ["A2 : A6", "Tracker", null],
    ["A2:A6:B3", "Tracker", null],
    ["A2.:.A6", "Tracker", null],
    ["Tracker!A2:Tracker!A6", "Other", null],
    ["Sheet1:Sheet3!B5", "Other", null],
    ["'Sheet 1:Sheet 3'!B5", "Other", null],
    ["Q1:Q4!B5", "Other", null],
    ["Tracker !B5", "Other", null],
    ["Tracker! B5", "Other", null],
    ["!B5", "Tracker", null],
    ['B5&"open', "Tracker", null],
    ["'Tracker!B5", "Other", null],
    ["'Tracker' B5", "Other", null],
    ["Table1[B5", "Tracker", null],
    ["B5]", "Tracker", null],
  ]);

  table("an inserted row", insert, [
    ["B3+B4+B6+B7", "Tracker", "B3+B5+B7+B8"],
    ["SUM(B2:B6)", "Tracker", "SUM(B2:B7)"],
    ["B1048576", "Tracker", "B1048576"],
  ]);

  it("grows a range over the header of a tracker with no jobs", () => {
    const first: RowMove = {
      sheet: "Tracker",
      lastJob: 1,
      inserted: 1,
      to: (row) => (row > 1 ? row + 1 : row),
    };
    expect(rewriteFormula("SUM(A2:A9)+A2+SUM(A3:A4)", "Tracker", first)).toBe(
      "SUM(A2:A10)+A3+SUM(A4:A5)",
    );
  });
});

describe("coversSomeJobs", () => {
  it.each([
    ["SUM(H2:H5)", "Tracker", true],
    ["SUM(H2:H6)", "Tracker", false],
    ["SUM(H2:H5)", "Other", false],
    ["SUM(Tracker!H2:H5)", "Other", true],
    ["Sheet1:Sheet3!B5", "Other", true],
    ["B3", "Tracker", false],
  ])("%s in %s: %s", (formula, home, expected) => {
    expect(coversSomeJobs(formula, home, "Tracker", 6)).toBe(expected);
  });
});

describe("rewriteRuleFormula", () => {
  const stays = { from: 2, to: 2 };

  it.each<[string, RowMove, { from: number; to: number }, string | null]>([
    ['$C2="x"', both, stays, '$C2="x"'],
    ["$H$3", both, stays, "$H$2"],
    ["H$3", swap, stays, "H$3"],
    ["H$2", swap, stays, "H$5"],
    ["COUNTIF($A$2:$A$6,$A2)", both, stays, "COUNTIF($A$2:$A$7,$A2)"],
    ["COUNTIF($A$2:$A$5,$A2)", both, stays, null],
    ["$A3<>$A2", swap, { from: 3, to: 5 }, "$A5<>$A4"],
    ["A2:C2", swap, { from: 2, to: 5 }, "A5:C5"],
    ["Lists!A2+Lists!$A$2", swap, { from: 2, to: 5 }, "Lists!A5+Lists!$A$2"],
    ["COUNTIF($A$2:$A2,$A2)", both, stays, "COUNTIF($A$2:$A2,$A2)"],
    ["SUM($A2:$A$6)", both, stays, "SUM($A2:$A$7)"],
    ["SUM($A$4:$A4)", both, stays, null],
    ["SUM($A2:$A$4)", both, stays, null],
    ["SUM(C:C)", swap, { from: 2, to: 5 }, "SUM(C:C)"],
    ["$A1", swap, { from: 2, to: 1 }, null],
    ["A2:INDEX(A:A,5)", swap, stays, null],
  ])("%s", (formula, m, anchor, expected) => {
    expect(rewriteRuleFormula(formula, "Tracker", m, anchor)).toBe(expected);
  });
});

describe("shiftFormula", () => {
  it.each([
    ["A1+$B2+C$3+$D$4", 2, 1, "B3+$B4+D$3+$D$4"],
    ["SUM(A1:B2)+Other!A1", 1, 1, "SUM(B2:C3)+Other!B2"],
    ['"A1"&LOG10(Z1)', 1, 1, '"A1"&LOG10(AA2)'],
    ["SUM(A:$B)+SUM(1:$2)", 1, 2, "SUM(C:$B)+SUM(2:$2)"],
    ["A1+B2", -1, 0, "#REF!+B1"],
    ["Other!A1+A2", 0, -1, "Other!#REF!+#REF!"],
    ["SUM(A1:B2)", -1, 0, "SUM(#REF!)"],
    ["XFD1048576", 1, 0, "#REF!"],
    ["XFD1", 0, 1, "#REF!"],
    ["Tracker!A1:Tracker!B2", 1, 0, "Tracker!A2:Tracker!B3"],
    ["[1]Tracker!A1", 1, 0, "[1]Tracker!A2"],
  ])("%s by %i, %i", (formula, rows, cols, expected) => {
    expect(shiftFormula(formula, rows, cols)).toBe(expected);
  });
});

describe("parseRange and formatRange", () => {
  it("reads cells and ranges", () => {
    expect(parseRange("B3")).toEqual({ top: 3, left: 1, bottom: 3, right: 1 });
    expect(parseRange("$A$1:C9")).toEqual({
      top: 1,
      left: 0,
      bottom: 9,
      right: 2,
    });
    expect(parseRange("C9:A1")).toEqual(parseRange("A1:C9"));
  });

  it.each(["C:C", "5:5", "", "A0", "XFE1", `A${MAX_ROW + 1}`, "A1:B2:C3"])(
    "is null for %j",
    (ref) => {
      expect(parseRange(ref)).toBeNull();
    },
  );

  it("writes them back", () => {
    expect(formatRange({ top: 3, left: 26, bottom: 3, right: 26 })).toBe("AA3");
    expect(formatRange({ top: 1, left: 0, bottom: 9, right: 16383 })).toBe(
      "A1:XFD9",
    );
  });
});

describe("moveSqref", () => {
  it.each<[string, RowMove, string]>([
    ["C2:C9", both, "C2:C10"],
    ["C2:C6", insert, "C2:C7"],
    ["C3:C4", swap, "C3:C4"],
    ["C4:C5", swap, "C2 C4"],
    ["C2:C3", both, "C2 C6"],
    ["C3:C9", insert, "C3 C5:C10"],
    ["A1:I1048576", both, "A1:I1048576"],
    ["A1:I1", both, "A1:I1"],
    ["B2 D5", swap, "D2 B5"],
    ["B2 B5", same, "B2 B5"],
    ["C7:C8", insert, "C8:C9"],
    ["C2 C3", same, "C2:C3"],
    ["C:C", swap, "C:C"],
  ])("%s", (sqref, m, expected) => {
    expect(moveSqref(sqref, m)).toBe(expected);
  });
});
