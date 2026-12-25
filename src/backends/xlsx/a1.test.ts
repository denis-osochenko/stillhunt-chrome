import { describe, expect, it } from "vitest";
import {
  areaName,
  cellName,
  columnName,
  columnNumber,
  MAX_COL,
  MAX_ROW,
  parseArea,
  parseCell,
  parseSqref,
  runs,
  sqrefName,
} from "./a1";

describe("a1.ts", () => {
  it.each([
    [1, "A"],
    [26, "Z"],
    [27, "AA"],
    [28, "AB"],
    [702, "ZZ"],
    [703, "AAA"],
    [MAX_COL, "XFD"],
  ])("names column %i %s and back", (n, name) => {
    expect(columnName(n)).toBe(name);
    expect(columnNumber(name)).toBe(n);
  });

  it("parses and names cells, ignoring $", () => {
    expect(cellName(7, 28)).toBe("AB7");
    expect(parseCell("$AB$7")).toEqual({ row: 7, col: 28 });
    for (const bad of ["", "A", "7", "A0", "XFE1", "A1048577", "A1:B2"])
      expect(parseCell(bad)).toBeNull();
  });

  it.each([
    ["B2", { r1: 2, c1: 2, r2: 2, c2: 2 }],
    ["B2:C9", { r1: 2, c1: 2, r2: 9, c2: 3 }],
    ["3:5", { r1: 3, c1: 1, r2: 5, c2: MAX_COL }],
    ["B:C", { r1: 1, c1: 2, r2: MAX_ROW, c2: 3 }],
    ["3:3", { r1: 3, c1: 1, r2: 3, c2: MAX_COL }],
  ])("parses the area %s and names it by its corners", (ref, area) => {
    expect(parseArea(ref)).toEqual(area);
    expect(parseArea(areaName(area))).toEqual(area);
    expect(areaName(area)).toMatch(/^[A-Z]+\d+(:[A-Z]+\d+)?$/);
  });

  it("orders the corners and ignores $", () => {
    expect(parseArea("$C$9:$B$2")).toEqual(parseArea("B2:C9"));
    expect(parseArea("$5:$3")).toEqual(parseArea("3:5"));
  });

  it("refuses what is not an area", () => {
    for (const bad of ["", "B", "3", "B2:C", "B:3", "A1:B2:C3", "0:1", "S!A1"])
      expect(parseArea(bad)).toBeNull();
  });

  it("reads and writes an sqref", () => {
    const areas = parseSqref(" A1  B2:C3 D:D ");
    expect(sqrefName(areas)).toBe("A1 B2:C3 D1:D1048576");
    expect(parseSqref("")).toEqual([]);
  });

  it("does not silently drop an area it cannot read", () => {
    expect(() => parseSqref("A1 #REF!")).toThrow(/#REF!/);
  });

  it("groups sorted rows into runs", () => {
    expect(runs([2, 3, 7])).toEqual([
      [2, 3],
      [7, 7],
    ]);
    expect(runs([])).toEqual([]);
  });
});
