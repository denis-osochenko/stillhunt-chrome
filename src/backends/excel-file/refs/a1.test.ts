import { describe, expect, it } from "vitest";
import {
  MAX_ROW,
  colIndex,
  colLetters,
  formatCell,
  formatRange,
  parseCell,
  parseRange,
  parseRanges,
} from "./a1";

describe("parseCell", () => {
  it.each([
    ["B3", { row: 3, col: 1 }],
    ["$B$3", { row: 3, col: 1 }],
    ["b3", { row: 3, col: 1 }],
    ["A1", { row: 1, col: 0 }],
    ["XFD1", { row: 1, col: 16383 }],
    [`XFD${MAX_ROW}`, { row: MAX_ROW, col: 16383 }],
  ])("reads %s", (a1, expected) => {
    expect(parseCell(a1)).toEqual(expected);
  });

  it.each([
    "XFE1", // past XFD
    "ZZZ1",
    `B${MAX_ROW + 1}`,
    "B0",
    "B05", // no leading zeros
    "B",
    "3",
    "B3x",
    "B3:B4",
    "",
  ])("refuses %s", (a1) => {
    expect(parseCell(a1)).toBeNull();
  });
});

describe("column letters", () => {
  it("converts both ways at the edges", () => {
    expect(colIndex("A")).toBe(0);
    expect(colIndex("Z")).toBe(25);
    expect(colIndex("AA")).toBe(26);
    expect(colIndex("XFD")).toBe(16383);
    expect(colLetters(0)).toBe("A");
    expect(colLetters(25)).toBe("Z");
    expect(colLetters(26)).toBe("AA");
    expect(colLetters(16383)).toBe("XFD");
  });
});

describe("formatCell", () => {
  it("writes a cell without marks", () => {
    expect(formatCell({ row: 3, col: 1 })).toBe("B3");
    expect(formatCell({ row: MAX_ROW, col: 16383 })).toBe(`XFD${MAX_ROW}`);
  });
});

describe("parseRange", () => {
  it("reads one cell as a range of one cell", () => {
    expect(parseRange("B3")).toEqual({
      from: { row: 3, col: 1 },
      to: { row: 3, col: 1 },
    });
  });

  it("reads absolute ends", () => {
    expect(parseRange("$A$1:$H$9")).toEqual({
      from: { row: 1, col: 0 },
      to: { row: 9, col: 7 },
    });
  });

  it("orders reversed ends on each axis", () => {
    expect(parseRange("H9:A1")).toEqual({
      from: { row: 1, col: 0 },
      to: { row: 9, col: 7 },
    });
    expect(parseRange("B9:A2")).toEqual({
      from: { row: 2, col: 0 },
      to: { row: 9, col: 1 },
    });
  });

  it.each(["A:A", "2:5", "A1:B2:C3", "A1:", "A1:xx", ""])(
    "refuses %s",
    (a1) => {
      expect(parseRange(a1)).toBeNull();
    },
  );
});

describe("formatRange", () => {
  it("writes one cell alone when both ends are the same", () => {
    expect(
      formatRange({ from: { row: 3, col: 1 }, to: { row: 3, col: 1 } }),
    ).toBe("B3");
  });

  it("writes two ends with a colon", () => {
    expect(
      formatRange({ from: { row: 1, col: 0 }, to: { row: 9, col: 7 } }),
    ).toBe("A1:H9");
  });
});

describe("parseRanges", () => {
  it("reads a space separated sqref", () => {
    expect(parseRanges("B2:B9 D2 $F$3:$F$4")).toEqual([
      { from: { row: 2, col: 1 }, to: { row: 9, col: 1 } },
      { from: { row: 2, col: 3 }, to: { row: 2, col: 3 } },
      { from: { row: 3, col: 5 }, to: { row: 4, col: 5 } },
    ]);
  });

  it("reads an empty sqref as no ranges", () => {
    expect(parseRanges("")).toEqual([]);
  });

  it("throws on a part that is not a range, so nothing is silently dropped", () => {
    expect(() => parseRanges("B2:B9 A:A")).toThrow(/A:A/);
  });
});
