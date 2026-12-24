import { describe, expect, it } from "vitest";
import { mapReferences, referencesOf, shiftFormula } from "./formula";

/** The references found, as `tab/text`. */
const found = (f: string) =>
  referencesOf(f, "Home").map(
    (r) => `${r.sheet}${r.sheetTo ? `..${r.sheetTo}` : ""}/${r.text}`,
  );

describe("formula references", () => {
  it.each([
    ["A1+b2", ["Home/A1", "Home/b2"]],
    ["SUM($A$2:A$9,$B3)", ["Home/$A$2:A$9", "Home/$B3"]],
    ['IF(A1="see B2 and ""C3""",1)', ["Home/A1"]],
    ["'My Jobs'!C4+Tracker!C5", ["My Jobs/'My Jobs'!C4", "Tracker/Tracker!C5"]],
    ["'Bob''s'!A1", ["Bob's/'Bob''s'!A1"]],
    ["SUM(A:C)+SUM(2:5)", ["Home/A:C", "Home/2:5"]],
    ["Tracker!$D:$D", ["Tracker/Tracker!$D:$D"]],
    ["LOG10(5)+ATAN2(1,2)+Q1_total+TAX2024x+A1B", []],
    ["SUM(Table1[[#This Row],[A1]])+[@B2]", []],
    ["[1]Tracker!A1+'[2]My Jobs'!B2:B3", []],
    ["SUM(Jan:Dec!A1)", ["Jan..Dec/Jan:Dec!A1"]],
    ["SUM('Jan 1:Dec'!A1:B2)", ["Jan 1..Dec/'Jan 1:Dec'!A1:B2"]],
    ['#REF!+1.5E3+IFERROR(Z9,"")', ["Home/Z9"]],
    ["Тракер!A1", ["Тракер/Тракер!A1"]],
    ['INDIRECT("A"&ROW())', []],
    [
      "XFD1048576+xfd1+SUM(A:XFD)",
      ["Home/XFD1048576", "Home/xfd1", "Home/A:XFD"],
    ],
    ["YTD2024*XFE1+ZZZ9+A1048577+SUM(XFE:ZZZ)", []],
    ["TAX2025", ["Home/TAX2025"]],
    ["Tracker!YTD2024+SUM(YTD2024:A1)", ["Home/A1"]],
  ])("finds them in %s", (formula, expected) => {
    expect(found(formula)).toEqual(expected);
  });

  it("replaces only what the callback names", () => {
    expect(
      mapReferences('A1&"A1"&B2', "H", (r) => (r.text === "A1" ? "C9" : null)),
    ).toBe('C9&"A1"&B2');
  });

  it("shifts the relative parts of a shared formula", () => {
    expect(shiftFormula('A2+$B2+C$2+$D$2+X!A:A+5:5+"A2"', 3, 1)).toBe(
      'B5+$B5+D$2+$D$2+X!B:B+8:8+"A2"',
    );
  });
});
