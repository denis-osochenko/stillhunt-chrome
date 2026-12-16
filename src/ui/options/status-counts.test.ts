import { describe, expect, it } from "vitest";
import type { TrackerRow } from "../../tracker/types";
import { countCurrent, countOf } from "./status-counts";

const row = (status: string[], n = 0): TrackerRow => ({
  ref: { key: `c${n}|t`, hint: n + 2 } as never,
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

describe("countCurrent", () => {
  it("is empty for no rows", () => {
    expect(countCurrent([]).size).toBe(0);
  });

  it("counts each row once, by its latest label", () => {
    const counts = countCurrent([
      row(["Applied"], 1),
      row(["Applied", "HR screening"], 2),
      row(["Saved", "Applied"], 3),
    ]);
    expect(countOf(counts, "Applied")).toBe(2);
    expect(countOf(counts, "HR screening")).toBe(1);
    expect(countOf(counts, "Saved")).toBe(0);
  });

  it("matches labels ignoring case and extra spaces", () => {
    const counts = countCurrent([row(["applied"], 1), row([" APPLIED  "], 2)]);
    expect(countOf(counts, "Applied")).toBe(2);
  });

  it("skips rows with an empty status", () => {
    const counts = countCurrent([row([], 1)]);
    expect(counts.size).toBe(0);
  });
});
