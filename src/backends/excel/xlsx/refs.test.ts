import { describe, expect, it } from "vitest";
import {
  columnName,
  columnNumber,
  mapFormula,
  parseArea,
  parseBox,
  parseBoxes,
  quoteSheet,
  shiftFormula,
  writeArea,
  writeBox,
  type FormulaRef,
} from "./refs";

/** The references `mapFormula` finds, as "sheet|text". */
function found(formula: string): string[] {
  const out: string[] = [];
  mapFormula(formula, (r: FormulaRef) => {
    const sheets = [r.sheet, r.lastSheet].filter((s) => s !== null).join(":");
    out.push(`${sheets}|${writeArea(r.area)}`);
    return null;
  });
  return out;
}

describe("refs", () => {
  it("names columns", () => {
    for (const [n, s] of [
      [1, "A"],
      [26, "Z"],
      [27, "AA"],
      [702, "ZZ"],
      [703, "AAA"],
      [16384, "XFD"],
    ] as const) {
      expect(columnName(n)).toBe(s);
      expect(columnNumber(s)).toBe(n);
    }
  });

  it("parses and writes areas", () => {
    for (const s of ["A1", "$B$2", "A$1:$C3", "A:C", "$1:$3"]) {
      const a = parseArea(s);
      expect(a && writeArea(a)).toBe(s);
    }
    for (const s of ["", "A", "1", "XFE1", "A0", "A1048577", "A1:B", "Name"])
      expect(parseArea(s), s).toBeNull();
  });

  it("parses boxes with their corners in order", () => {
    expect(parseBox("C5:A2")).toEqual({ c1: 1, r1: 2, c2: 3, r2: 5 });
    expect(parseBoxes("A1 B2:B3").map(writeBox)).toEqual(["A1", "B2:B3"]);
  });

  it("finds references with every kind of sheet name", () => {
    expect(
      found(
        `A1+Tracker!$B$2:C3+'Bob''s jobs'!D4+Jan:Mar!A1+'A b:C d'!B2+Дані!A:A+Tracker!A2:Tracker!B9`,
      ),
    ).toEqual([
      "|A1",
      "Tracker|$B$2:C3",
      "Bob's jobs|D4",
      "Jan:Mar|A1",
      "A b:C d|B2",
      "Дані|A:A",
      "Tracker|A2:B9",
    ]);
  });

  it("leaves strings, names, functions, numbers, tables and other workbooks alone", () => {
    expect(
      found(
        `LOG10(5)+"A1 ""B2"" C3"+Tab1_x+Rate.A1+Jobs[A1]+Jobs[[#This Row],[B2]]+[1]Tracker!A5+'[2]My tab'!B6+1.5+TRUE+#REF!+R2D2x+A1B`,
      ),
    ).toEqual([]);
  });

  it("finds references next to operators, unions and spills", () => {
    expect(found(`SUM(A1,B2 C3)*-D4#+@E5&F6%`)).toEqual([
      "|A1",
      "|B2",
      "|C3",
      "|D4",
      "|E5",
      "|F6",
    ]);
  });

  it("marks an end of a range the formula works out", () => {
    const open: string[] = [];
    mapFormula(
      "OFFSET( $A$2,0,0,COUNTA(A:A))+$B$2:INDEX(B:B,9)+INDEX(C:C,1):$C$9+D5",
      (r) => {
        if (r.open) open.push(writeArea(r.area));
        return null;
      },
    );
    expect(open).toEqual(["$A$2", "$B$2", "$C$9"]);
  });

  it("puts the new area back behind the same sheet name", () => {
    const next = mapFormula(
      `"A2"&A2&'My tab'!$A$2&Tracker!B2:Tracker!B4`,
      ({ area }) =>
        area.rows && {
          ...area,
          rows: [
            { ...area.rows[0], at: area.rows[0].at + 10 },
            { ...area.rows[1], at: area.rows[1].at + 10 },
          ],
        },
    );
    expect(next).toBe(`"A2"&A12&'My tab'!$A$12&Tracker!B12:Tracker!B14`);
  });

  it("shifts relative parts only, wrapping at the edge of the sheet", () => {
    expect(shiftFormula("A2*$B2+C$2+$D$2+SUM(E:E)", 3, 1)).toBe(
      "B5*$B5+D$2+$D$2+SUM(F:F)",
    );
    expect(shiftFormula("A1", -1, 0)).toBe("A1048576");
  });

  it("quotes sheet titles", () => {
    expect(quoteSheet("Bob's")).toBe("'Bob''s'");
  });
});
