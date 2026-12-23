import { describe, expect, it } from "vitest";
import {
  areaName,
  keepable,
  mapArea,
  mapSpan,
  parseArea,
  parseSqref,
  sqrefName,
  type RowMove,
} from "./refs";

const swap: RowMove = {
  kind: "permute",
  to: new Map([
    [2, 4],
    [4, 2],
  ]),
  last: 5,
};
const insert: RowMove = { kind: "insert", last: 5 };

describe("areas", () => {
  it.each(["B3", "A2:C9", "A2:C2"])("reads %s back", (ref) => {
    expect(
      areaName(parseArea(ref) as NonNullable<ReturnType<typeof parseArea>>),
    ).toBe(ref);
  });

  it("reads whole columns and rows, and refuses other text", () => {
    expect(parseArea("B:C")).toMatchObject({ r1: 1, r2: 1048576, c1: 1 });
    expect(parseArea("$2:$3")).toMatchObject({ r1: 2, r2: 3, c1: 0 });
    expect(parseArea("name")).toBeNull();
    expect(parseArea("A1:B2:C3")).toBeNull();
  });
});

describe("rows that move", () => {
  it("keeps one row, all jobs, the header or rows below the jobs", () => {
    expect(keepable(3, 3, 5)).toBe(true);
    expect(keepable(2, 5, 5)).toBe(true);
    expect(keepable(1, 1, 5)).toBe(true);
    expect(keepable(6, 20, 5)).toBe(true);
    expect(keepable(2, 4, 5)).toBe(false);
    expect(keepable(3, 9, 5)).toBe(false);
  });

  it("grows a block over every job when a row is inserted", () => {
    expect(mapSpan(insert, 2, 5)).toEqual([2, 6]);
    expect(mapSpan(insert, 1, 5)).toEqual([1, 6]);
    expect(mapSpan(insert, 3, 3)).toEqual([4, 4]);
    expect(mapSpan(swap, 2, 5)).toEqual([2, 5]);
  });

  it("splits a format list so each cell follows its job", () => {
    const out = sqrefName(parseSqref("C2:C3").flatMap((a) => mapArea(swap, a)));
    expect(out).toBe("C3:C4");
    expect(
      sqrefName(parseSqref("C4:C9").flatMap((a) => mapArea(swap, a))),
    ).toBe("C2 C5:C9");
  });
});
