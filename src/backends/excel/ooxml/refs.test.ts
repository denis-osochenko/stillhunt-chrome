import { describe, expect, it } from "vitest";
import {
  columnLetters,
  columnNumber,
  MAX_ROW,
  parseArea,
  parseCell,
  parseSqref,
  printArea,
  printSqref,
  without,
} from "./refs";

describe("addresses", () => {
  it("columns both ways", () => {
    for (const [n, s] of [
      [1, "A"],
      [26, "Z"],
      [27, "AA"],
      [702, "ZZ"],
      [703, "AAA"],
      [16384, "XFD"],
    ] as const) {
      expect(columnLetters(n)).toBe(s);
      expect(columnNumber(s)).toBe(n);
    }
    expect(columnNumber("ab")).toBe(28);
  });

  it("cells with and without $", () => {
    expect(parseCell("$B$12")).toEqual({ row: 12, col: 2 });
    expect(parseCell("b2")).toEqual({ row: 2, col: 2 });
    expect(parseCell("B")).toBeNull();
    expect(parseCell("ABCD1")).toBeNull();
  });

  it("areas, whole columns and rows, in any order of their ends", () => {
    const back = (s: string) => printArea(parseArea(s) as never);
    expect(back("C9:B2")).toBe("B2:C9");
    expect(back("$B$2:$B$2")).toBe("B2");
    expect(back("C:B")).toBe("B1:C1048576");
    expect(back("5:2")).toBe("A2:XFD5");
    expect(parseArea("B:B")).toMatchObject({ top: 1, bottom: MAX_ROW });
    expect(parseArea("A1:B2:C3")).toBeNull();
    expect(parseArea("A1:name")).toBeNull();
  });

  it("lists of areas", () => {
    expect(printSqref(parseSqref(" A1  B2:C3 ") ?? [])).toBe("A1 B2:C3");
    expect(parseSqref("A1 x")).toBeNull();
  });

  it("cuts an area out of another", () => {
    const cut = (a: string, b: string): string =>
      printSqref(without(parseArea(a) as never, parseArea(b) as never));
    expect(cut("D2:D9", "D4:D5")).toBe("D2:D3 D6:D9");
    expect(cut("C2:E9", "D4:D5")).toBe("C2:E3 C4:C5 E4:E5 C6:E9");
    expect(cut("D2:D9", "E1:E9")).toBe("D2:D9");
    expect(cut("D2:D9", "D1:D20")).toBe("");
  });
});
