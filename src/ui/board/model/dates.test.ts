import { describe, expect, it } from "vitest";
import { filterLabel, inRange, rangeLabel, rangeOf } from "./dates";

describe("rangeOf", () => {
  it("today is today", () => {
    expect(rangeOf("today", "2026-12-18")).toEqual({
      from: "2026-12-18",
      to: "2026-12-18",
    });
  });
  it("last7 is today and the 6 days before", () => {
    expect(rangeOf("last7", "2026-12-18")).toEqual({
      from: "2026-12-12",
      to: "2026-12-18",
    });
    expect(rangeOf("last7", "2026-01-03")).toEqual({
      from: "2025-12-28",
      to: "2026-01-03",
    });
  });
  it("last14, last30, last90", () => {
    expect(rangeOf("last14", "2026-12-18")).toEqual({
      from: "2026-12-05",
      to: "2026-12-18",
    });
    expect(rangeOf("last30", "2026-12-18")).toEqual({
      from: "2026-11-19",
      to: "2026-12-18",
    });
    expect(rangeOf("last90", "2026-12-18")).toEqual({
      from: "2026-09-20",
      to: "2026-12-18",
    });
  });
  it("last7 on a leap day", () => {
    expect(rangeOf("last7", "2028-02-29")).toEqual({
      from: "2028-02-23",
      to: "2028-02-29",
    });
  });
  it("last7 crossing the year", () => {
    expect(rangeOf("last7", "2027-01-01")).toEqual({
      from: "2026-12-26",
      to: "2027-01-01",
    });
  });
  it("thisMonth runs from the 1st to today", () => {
    expect(rangeOf("thisMonth", "2026-12-18")).toEqual({
      from: "2026-12-01",
      to: "2026-12-18",
    });
  });
  it("thisMonth at the year edge", () => {
    expect(rangeOf("thisMonth", "2026-01-05")).toEqual({
      from: "2026-01-01",
      to: "2026-01-05",
    });
  });
  it("thisMonth ending on a leap day", () => {
    expect(rangeOf("thisMonth", "2028-02-29")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });
  it("lastMonth is the whole previous month", () => {
    expect(rangeOf("lastMonth", "2026-12-18")).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });
  it("lastMonth at the year edge", () => {
    expect(rangeOf("lastMonth", "2026-01-15")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
  });
  it("lastMonth one year earlier", () => {
    expect(rangeOf("lastMonth", "2027-01-15")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });
  it("lastMonth ends on the real month length, leap years included", () => {
    expect(rangeOf("lastMonth", "2026-03-05")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(rangeOf("lastMonth", "2024-03-10")).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
    });
  });
  it("custom swaps from > to", () => {
    expect(rangeOf("custom", "2026-12-18", "2026-12-18", "2026-11-19")).toEqual(
      { from: "2026-11-19", to: "2026-12-18" },
    );
  });
  it("custom swaps and labels a reversed range", () => {
    const swapped = rangeOf("custom", "2026-12-18", "2026-12-18", "2026-12-01");
    expect(swapped).toEqual({ from: "2026-12-01", to: "2026-12-18" });
    expect(swapped && rangeLabel(swapped)).toBe("1–18 Dec");
  });
  it("custom without both bounds is null", () => {
    expect(rangeOf("custom", "2026-12-18")).toBeNull();
    expect(rangeOf("custom", "2026-12-18", "2026-11-19")).toBeNull();
    expect(rangeOf("custom", "2026-12-18", undefined, "2026-12-18")).toBeNull();
  });
});

describe("rangeLabel", () => {
  it("same month", () => {
    expect(rangeLabel({ from: "2026-12-12", to: "2026-12-18" })).toBe(
      "12–18 Dec",
    );
  });
  it("across months", () => {
    expect(rangeLabel({ from: "2025-12-28", to: "2026-01-03" })).toBe(
      "28 Dec – 3 Jan",
    );
  });
  it("across a year", () => {
    expect(rangeLabel({ from: "2026-12-28", to: "2027-01-03" })).toBe(
      "28 Dec – 3 Jan",
    );
  });
  it("whole month", () => {
    expect(rangeLabel({ from: "2026-11-01", to: "2026-11-30" })).toBe(
      "1–30 Nov",
    );
  });
  it("one day", () => {
    expect(rangeLabel({ from: "2026-12-18", to: "2026-12-18" })).toBe("18 Dec");
  });
});

describe("filterLabel", () => {
  it("any", () => {
    expect(filterLabel({ kind: "any" }, 14, "2026-12-18")).toBe("Any date");
  });
  it("preset with field", () => {
    expect(
      filterLabel(
        { kind: "range", field: "updated", preset: "last30" },
        14,
        "2026-12-18",
      ),
    ).toBe("Updated · Last 30 days");
    expect(
      filterLabel(
        { kind: "range", field: "added", preset: "today" },
        14,
        "2026-12-18",
      ),
    ).toBe("Added · Today");
  });
  it("custom shows its range", () => {
    expect(
      filterLabel(
        {
          kind: "range",
          field: "added",
          preset: "custom",
          from: "2026-11-01",
          to: "2026-11-30",
        },
        14,
        "2026-12-18",
      ),
    ).toBe("Added · 1–30 Nov");
  });
  it("custom without both bounds falls back to the menu name", () => {
    expect(
      filterLabel(
        { kind: "range", field: "updated", preset: "custom" },
        14,
        "2026-12-18",
      ),
    ).toBe("Updated · Custom range");
  });
  it("stale carries the setting", () => {
    expect(filterLabel({ kind: "stale" }, 14, "2026-12-18")).toBe(
      "⚠ No change 14+ days",
    );
    expect(filterLabel({ kind: "stale" }, 30, "2026-12-18")).toBe(
      "⚠ No change 30+ days",
    );
  });
});

describe("inRange", () => {
  const r = { from: "2026-12-12", to: "2026-12-18" };
  it("undefined is never in range", () => {
    expect(inRange(undefined, r)).toBe(false);
  });
  it("bounds are included", () => {
    expect(inRange("2026-12-12", r)).toBe(true);
    expect(inRange("2026-12-18", r)).toBe(true);
    expect(inRange("2026-12-15", r)).toBe(true);
  });
  it("outside is false", () => {
    expect(inRange("2026-12-11", r)).toBe(false);
    expect(inRange("2026-12-19", r)).toBe(false);
  });
});
