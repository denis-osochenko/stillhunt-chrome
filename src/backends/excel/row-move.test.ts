import { describe, expect, it } from "vitest";
import { parseSqref, sqrefText } from "./refs";
import { RowMove, SteadyRows } from "./row-move";

/** Rows 2..5 hold jobs; the last one goes first. */
const lastFirst = new RowMove(5, [3, 0, 1, 2], false);
/** A new row that ends up third among five. */
const inserted = new RowMove(5, [1, 2, 0, 3, 4], true);

const areas = (m: RowMove, s: string): string =>
  sqrefText(m.areas(parseSqref(s)));

describe("RowMove", () => {
  it("moves each job and nothing else", () => {
    expect([1, 2, 3, 4, 5, 6, 9].map((r) => lastFirst.row(r))).toEqual([
      1, 3, 4, 5, 2, 6, 9,
    ]);
    expect(lastFirst.inserted).toBeNull();
  });

  it("puts a new row in its sorted place and the rest below it", () => {
    expect(inserted.inserted).toBe(4);
    expect([2, 3, 4, 5, 6].map((r) => inserted.row(r))).toEqual([
      2, 3, 5, 6, 7,
    ]);
  });

  it("knows when nothing moves", () => {
    expect(new RowMove(5, null, false).idle).toBe(true);
    expect(new RowMove(5, [0, 1, 2, 3], false).idle).toBe(true);
    expect(lastFirst.idle).toBe(false);
    expect(new RowMove(1, null, true).idle).toBe(false);
  });

  it("a range over all jobs keeps holding all, a new one included", () => {
    expect(lastFirst.span(2, 5)).toEqual([2, 5]);
    expect(lastFirst.span(1, 100)).toEqual([1, 100]);
    expect(new RowMove(5, null, true).span(2, 5)).toEqual([2, 6]);
    expect(new RowMove(1, null, true).span(1, 2)).toEqual([1, 3]);
    expect(inserted.span(2, 1048576)).toEqual([2, 1048576]);
  });

  it("a range over some jobs follows them while they stand together", () => {
    expect(lastFirst.span(2, 3)).toEqual([3, 4]);
    expect(lastFirst.span(4, 5)).toBeNull();
    // Only the new row came between them: it joins the range.
    expect(inserted.span(3, 4)).toEqual([3, 5]);
    expect(new RowMove(5, null, true).span(2, 3)).toEqual([3, 4]);
  });

  it("splits a list of areas instead of failing", () => {
    expect(areas(lastFirst, "A4:B5")).toBe("A2:B2 A5:B5");
    expect(areas(lastFirst, "A4:A8 C3")).toBe("A2 A5 A6:A8 C4");
    expect(areas(inserted, "A2:A5")).toBe("A2:A6");
  });

  it("names what holds a reference that cannot be kept", () => {
    const corner = (row: number) => ({
      col: 1,
      colAbs: true,
      row,
      rowAbs: true,
    });
    const range = { kind: "cells", from: corner(4), to: corner(5) } as const;
    expect(() => lastFirst.area(range, "a chart")).toThrow(
      /it contains a chart, which .* can't keep safely/,
    );
  });
});

describe("SteadyRows", () => {
  it("refuses a range over some of several jobs even though nothing moves", () => {
    const steady = new SteadyRows(5);
    expect(steady.span(2, 5)).toEqual([2, 5]);
    expect(steady.span(3, 3)).toEqual([3, 3]);
    expect(steady.span(7, 9)).toEqual([7, 9]);
    expect(steady.span(2, 4)).toBeNull();
    expect(areas(steady, "A2:A3")).toBe("A2:A3");
  });
});
