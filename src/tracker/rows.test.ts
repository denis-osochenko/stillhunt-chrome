import { describe, expect, it } from "vitest";
import { parseTracker } from "./parse";
import { FIELD_LIMITS, resolveRow, rowToCells } from "./rows";

const rows = parseTracker({
  main: [
    ["Company", "Title"],
    ["A", "x"],
    ["B", "y"],
    ["B", "y"],
    ["C", "z"],
  ],
}).rows;

describe("resolveRow", () => {
  it("stale hint falls back to key", () => {
    const r = resolveRow(rows, { key: "c\u0000z", rowNumber: 2 });
    expect(r.ok && r.row.ref.rowNumber).toBe(5);
  });
  it("ambiguous even with hint (key not unique)", () => {
    expect(resolveRow(rows, { key: "b\u0000y", rowNumber: 3 })).toEqual({
      ok: false,
      code: "AmbiguousRow",
    });
  });
  it("absent", () => {
    expect(resolveRow(rows, { key: "q\u0000q", rowNumber: 2 })).toEqual({
      ok: false,
      code: "RowNotFound",
    });
  });
});

it("FIELD_LIMITS holds the field limits", () => {
  expect(FIELD_LIMITS).toEqual({
    company: 200,
    title: 200,
    link: 2000,
    salary: 200,
    notes: 5000,
    extra: 5000,
  });
});

describe("rowToCells", () => {
  it("places values at mapped indices", () => {
    const cells = rowToCells(
      {
        company: "A",
        title: "T",
        status: "Saved",
        addedOn: "2026-01-01",
        salary: "5",
      },
      { Company: 2, Title: 0, Status: 3, "Added on": 4 },
      6,
    );
    expect(cells).toEqual(["T", "", "A", "Saved", "2026-01-01", ""]);
  });
});
