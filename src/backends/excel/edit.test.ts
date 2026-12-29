import { describe, expect, it } from "vitest";
import { rowMove, setDate, writeTable } from "./edit";
import { Workbook } from "./ooxml/workbook";

const sheet = () => Workbook.blank().addSheet("Tracker");

describe("rowMove", () => {
  it("is null when nothing moves", () => {
    expect(rowMove("Tracker", 4, null)).toBeNull();
  });

  it("maps each old row to its place in the order, and leaves the rest", () => {
    const move = rowMove("Tracker", 4, [2, 0, 1]);
    expect([2, 3, 4, 5].map((r) => move?.to(r))).toEqual([3, 4, 2, 5]);
    expect(move).toMatchObject({ sheet: "Tracker", lastJob: 4, inserted: 0 });
  });

  it("counts a new row as the first of the order", () => {
    // The new row goes to the second place.
    const move = rowMove("Tracker", 3, [1, 0, 2], 1);
    expect([2, 3, 9].map((r) => move?.to(r))).toEqual([2, 4, 10]);
  });

  it("a new row at the top moves every other one down", () => {
    const move = rowMove("Tracker", 3, null, 1);
    expect([2, 3, 9].map((r) => move?.to(r))).toEqual([3, 4, 10]);
  });
});

describe("setDate", () => {
  it("writes a serial number, shown as a date", () => {
    const s = sheet();
    setDate(s, 2, 0, "2026-03-15");
    expect(s.values()[1]?.[0]).toBe(46096);
    expect(s.formatOf(2, 0)).toBe("yyyy-mm-dd");
  });

  it("clears the cell for no date", () => {
    const s = sheet();
    setDate(s, 2, 0, "2026-03-15");
    setDate(s, 2, 0, "");
    expect(s.values()).toEqual([]);
  });
});

describe("writeTable", () => {
  it("touches only the cells that differ", () => {
    const s = sheet();
    s.set(1, 0, 12);
    expect(writeTable(s, [[12]], [["12"]])).toBe(false);
    expect(s.values()).toEqual([[12]]);
    expect(writeTable(s, [[12]], [["12", "x"], ["y"]])).toBe(true);
    expect(s.values()).toEqual([[12, "x"], ["y"]]);
  });
});
