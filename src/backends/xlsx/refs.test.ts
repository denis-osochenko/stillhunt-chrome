import { describe, expect, it } from "vitest";
import {
  address,
  colIndex,
  colLetters,
  formatCell,
  MAX_ROW,
  parseCell,
  RowMap,
  rowMapOf,
  rewriteFormula,
  shiftFormula,
  shiftRef,
  shiftSqref,
  translateFormula,
  refersToSheet,
  UnsafeRows,
} from "./refs";

describe("column letters and cell refs", () => {
  it("converts between column numbers and letters", () => {
    expect([0, 1, 25, 26, 27, 701, 702, 16383].map(colLetters)).toEqual([
      "A",
      "B",
      "Z",
      "AA",
      "AB",
      "ZZ",
      "AAA",
      "XFD",
    ]);
    expect(colIndex("AA")).toBe(26);
    expect(colIndex("xfd")).toBe(16383);
  });

  it("parses and formats cell references with their $ markers", () => {
    expect(parseCell("$B$12")).toEqual({
      col: 1,
      row: 12,
      colAbs: true,
      rowAbs: true,
    });
    expect(parseCell("c3")).toEqual({
      col: 2,
      row: 3,
      colAbs: false,
      rowAbs: false,
    });
    expect(parseCell("1A")).toBeNull();
    expect(formatCell({ col: 1, row: 12, colAbs: true, rowAbs: false })).toBe(
      "$B12",
    );
    expect(address(3, 7)).toBe("D7");
  });
});

describe("RowMap", () => {
  it("is the identity without moves", () => {
    const map = RowMap.identity(5);
    expect(map.moved).toBe(false);
    expect(map.row(3)).toBe(3);
    expect(map.row(9)).toBe(9);
    expect(map.range(2, 4)).toEqual([2, 4]);
  });

  it("maps a sorted block: rows follow their jobs", () => {
    // Rows 2..4 become 4,2,3 (origin of new rows 2..4 is 2,0,1 zero-based relative to data).
    const map = RowMap.fromOrigin([0, 3, 1, 2], 4);
    expect(map.moved).toBe(true);
    expect(map.row(2)).toBe(3);
    expect(map.row(3)).toBe(4);
    expect(map.row(4)).toBe(2);
  });

  it("keeps a range that covers the same jobs, and widens it over an inserted row", () => {
    const sorted = RowMap.fromOrigin([0, 2, 1, 3], 4);
    expect(sorted.range(2, 4)).toEqual([2, 4]);
    expect(sorted.range(2, MAX_ROW)).toEqual([2, MAX_ROW]);
    // A new row inserted at the top moves every data row down by one.
    const inserted = RowMap.fromOrigin([0, null, 1, 2, 3], 4);
    expect(inserted.row(2)).toBe(3);
    expect(inserted.range(2, MAX_ROW)).toEqual([2, MAX_ROW]);
  });

  it("maps a range over one job's row to that row, and keeps it there after an insert above", () => {
    // One job (row 2): a new job is inserted above it, so the job is row 3.
    const inserted = RowMap.fromOrigin([0, null, 1], 2);
    expect(inserted.range(2, 2)).toEqual([3, 3]);
    expect(shiftRef("I2:J2", inserted)).toBe("I3:J3");
    expect(shiftRef("F2:G2", inserted)).toBe("F3:G3");
    // A range that runs past the one job, to a row below it, still grows over the table.
    expect(shiftRef("I2:I100", inserted)).toBe("I2:I101");
  });

  it("maps an exact range over every job, with two jobs, as a range that moves with its rows", () => {
    const inserted = RowMap.fromOrigin([0, null, 1, 2], 3);
    expect(shiftRef("I2:J3", inserted)).toBe("I3:J4");
    const sorted = RowMap.fromOrigin([0, 2, 1], 3);
    expect(shiftRef("I2:J3", sorted)).toBe("I2:J3");
  });

  it("refuses a range whose rows are split by other rows", () => {
    // Old row 2 moves to 2, old row 3 to 4 and old row 4 to 3: rows 2..3 are split by row 4.
    const map = RowMap.fromOrigin([0, 1, 3, 2], 4);
    expect(() => map.range(2, 3)).toThrow(UnsafeRows);
    expect(() => map.range(2, 3)).toThrow(
      "a range that refers to rows that move",
    );
  });

  it("moves rows past the data by the rows added above them, within the sheet", () => {
    const inserted = RowMap.fromOrigin([0, null, 1], 2);
    expect(inserted.row(50)).toBe(51);
    expect(RowMap.fromOrigin([0, 1, 2], 2).row(0)).toBe(0);
    expect(() => RowMap.fromOrigin([0, 1], 3).row(3)).toThrow(UnsafeRows);
  });

  it("builds from an optional origin", () => {
    expect(rowMapOf(undefined, 3).moved).toBe(false);
    expect(rowMapOf([0, 1, 2], 3).moved).toBe(false);
  });
});

describe("formula references", () => {
  it("shifts cell references of the target sheet and keeps everything else", () => {
    const map = RowMap.fromOrigin([0, 2, 1], 3);
    expect(shiftFormula("B2*2+$C$3", "Tracker", true, map)).toBe("B3*2+$C$2");
    expect(shiftFormula('"B2"&B2', "Tracker", true, map)).toBe('"B2"&B3');
    expect(shiftFormula("Tracker!B2+Other!B2", "Tracker", false, map)).toBe(
      "Tracker!B3+Other!B2",
    );
    expect(shiftFormula("'Tracker'!B2", "Tracker", false, map)).toBe(
      "'Tracker'!B3",
    );
    expect(shiftFormula("B2", "Tracker", false, map)).toBe("B2");
    expect(shiftFormula("LOG10(B2)+ABC1X", "Tracker", true, map)).toBe(
      "LOG10(B3)+ABC1X",
    );
  });

  it("leaves whole columns and names alone", () => {
    const map = RowMap.fromOrigin([0, 2, 1], 3);
    expect(shiftFormula("SUM(B:B)+MyName", "Tracker", true, map)).toBe(
      "SUM(B:B)+MyName",
    );
  });

  it("shifts ranges only when they stay one block", () => {
    const map = RowMap.fromOrigin([0, 2, 1, 3], 4);
    expect(shiftRef("A2:A3", map)).toBe("A2:A3");
    expect(shiftRef("$A$2:A4", map)).toBe("$A$2:A4");
    expect(() => shiftRef("A2:A2", map)).not.toThrow();
    const split = RowMap.fromOrigin([0, 1, 3, 2], 4);
    expect(() => shiftFormula("SUM(A2:A3)", "Tracker", true, split)).toThrow(
      UnsafeRows,
    );
    expect(shiftFormula("SUM(A2:A4)", "Tracker", true, split)).toBe(
      "SUM(A2:A4)",
    );
    expect(shiftRef("A3:A2", RowMap.fromOrigin([0, 2, 1, 3], 4))).toBe("A3:A2");
  });

  it("shifts row ranges and space separated sqrefs", () => {
    const map = RowMap.fromOrigin([0, 2, 1], 3);
    expect(shiftRef("2:2", map)).toBe("3:3");
    expect(shiftSqref("B2 C2:C3", RowMap.identity(3))).toBe("B2 C2:C3");
    expect(shiftSqref("B2 A1", map)).toBe("B3 A1");
  });

  it("translates a shared formula by an offset: relative parts move, absolute parts stay", () => {
    expect(translateFormula("B2*$C$1+A$3", 2, 1)).toBe("C4*$C$1+B$3");
    expect(translateFormula("2:5+A", 1, 0)).toBe("3:6+A");
    expect(() => translateFormula("A1", -1, 0)).toThrow(UnsafeRows);
  });

  it("tokenises references and skips strings and names", () => {
    const seen: string[] = [];
    rewriteFormula("IF(A1=\"A1\",Sheet1!B2:C3,'x y'!$D$4)", (sheet, ref) => {
      seen.push(`${sheet ?? "-"}:${ref}`);
      return ref;
    });
    expect(seen).toEqual(["-:A1", "Sheet1:B2:C3", "x y:$D$4"]);
  });

  it("reads unquoted sheet names of any letters, as Excel writes them", () => {
    const map = RowMap.fromOrigin([0, 2, 1], 3);
    expect(shiftFormula("Трекер!B2", "Трекер", false, map)).toBe("Трекер!B3");
    expect(shiftFormula("Übersicht!B2", "Трекер", false, map)).toBe(
      "Übersicht!B2",
    );
    expect(shiftFormula("Трекер2!B2", "Трекер", false, map)).toBe("Трекер2!B2");
    expect(shiftFormula("Данные!B2", "Трекер", true, map)).toBe("Данные!B2");
    expect(shiftFormula("Данные!B2+B2", "Трекер", true, map)).toBe(
      "Данные!B2+B3",
    );
  });

  it("recognises formulas that refer to a sheet's rows", () => {
    expect(refersToSheet("B2+1", "Tracker", true)).toBe(true);
    expect(refersToSheet("Other!B2", "Tracker", true)).toBe(false);
    expect(refersToSheet("SUM(B:B)", "Tracker", true)).toBe(false);
    expect(refersToSheet("Tracker!B2", "Tracker", false)).toBe(true);
  });
});
