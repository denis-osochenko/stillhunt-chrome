import { describe, expect, it } from "vitest";
import {
  mapArea,
  mapBoxes,
  mapRows,
  mapSqref,
  PARTIAL,
  stay,
  type RowMove,
} from "./moves";
import {
  parseArea,
  parseBoxes,
  writeArea,
  writeBox,
  type Area,
} from "./xlsx/refs";

/** Jobs in rows 2-5; row 5 goes to the top, and a job is added in row 6 that ends in row 4. */
const PLACES: Record<number, number> = { 2: 3, 3: 5, 4: 6, 5: 2, 6: 4 };
const move: RowMove = {
  moves: true,
  last: 5,
  newLast: 6,
  end: 6,
  to: (r) => PLACES[r] ?? r,
};

describe("moves", () => {
  it.each([
    [3, 3, [5, 5]], // one job
    [1, 1, [1, 1]],
    [2, 5, [2, 6]], // the whole list grows
    [1, 5, [1, 6]],
    [2, 1000, [2, 1000]],
    [2, 4, PARTIAL],
    [3, 5, PARTIAL],
    [1, 2, PARTIAL],
    [8, 20, [8, 20]], // below the list
  ])("rows %i-%i", (a, b, expected) => {
    expect(mapRows(a, b, move)).toEqual(expected);
  });

  it("keeps the $ signs and the order of the corners", () => {
    const at = (s: string) => mapArea(parseArea(s) as Area, move) as Area;
    expect(writeArea(at("$A$5:B2"))).toBe("$A$6:B2");
    expect(writeArea(at("$C3"))).toBe("$C5");
    expect(writeArea(at("A:C"))).toBe("A:C");
  });

  it("takes a box over some jobs apart and joins rows that meet again", () => {
    expect(mapBoxes(parseBoxes("C2:C3"), move).map(writeBox)).toEqual([
      "C3",
      "C5",
    ]);
    expect(mapSqref("C4:C5 C1 C3", move)).toBe("C1:C2 C5:C6");
    expect(mapSqref("A2:B5  D9", move)).toBe("A2:B6 D9");
  });

  it("does not go through the empty rows below the list one by one", () => {
    let asked = 0;
    const to = (r: number) => (asked++, move.to(r));
    expect(mapSqref("B3:B1048576", { ...move, to })).toBe("B2 B4:B1048576");
    expect(asked).toBeLessThan(20);
  });

  it("puts the topmost piece first: rules are written for it", () => {
    expect(mapSqref("A3 A5", move)).toBe("A2 A5");
    // The column it is written for stays the first one.
    expect(mapSqref("D2:D5 A2:A5", move)).toBe("D2:D6 A2:A6");
  });

  it("leaves the text alone when nothing moves", () => {
    expect(mapSqref("C2:C3  C5", stay(5))).toBe("C2:C3  C5");
  });
});
