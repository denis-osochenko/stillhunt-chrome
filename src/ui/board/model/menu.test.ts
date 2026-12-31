import { describe, expect, it } from "vitest";
import type { LabelDef, TrackerRow } from "@/tracker/types";
import { mostUsed } from "./menu";

const row = (status: string[], n = 0): TrackerRow => ({
  ref: { key: `k${n}`, rowNumber: n + 2 },
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

const label = (l: string, category = ""): LabelDef => ({ label: l, category });

describe("mostUsed", () => {
  it("counts rows by their current label and returns the labels' spelling", () => {
    const labels = [label("Applied"), label("HR screening"), label("Saved")];
    const rows = [
      row(["Applied"], 1),
      row(["HR screening", "Applied"], 2),
      row([" Saved "], 3),
    ];
    expect(mostUsed(rows, labels, "", 5)).toEqual([
      { label: "Applied", count: 2 },
      { label: "Saved", count: 1 },
    ]);
  });

  it("drops labels no job holds and rows whose label is not in labels", () => {
    const labels = [label("Applied"), label("Saved")];
    const rows = [
      row(["Applied"], 1),
      row(["Unknown"], 2),
      row([], 3),
      row([""], 4),
    ];
    expect(mostUsed(rows, labels, "", 5)).toEqual([
      { label: "Applied", count: 1 },
    ]);
  });

  it("sorts by count descending and breaks ties in labels order", () => {
    const labels = [
      label("Beta"),
      label("Alpha"),
      label("Gamma"),
      label("Delta"),
    ];
    const rows = [
      row(["Beta"], 1),
      row(["Alpha"], 2),
      row(["Gamma"], 3),
      row(["Delta"], 4),
      row(["Delta", "Beta"], 5),
    ];
    // Beta 2; Alpha, Gamma, Delta tie at 1 in labels order.
    expect(mostUsed(rows, labels, "", 5)).toEqual([
      { label: "Beta", count: 2 },
      { label: "Alpha", count: 1 },
      { label: "Gamma", count: 1 },
      { label: "Delta", count: 1 },
    ]);
  });

  it("leaves out the excluded label, matched by fold", () => {
    const labels = [label("Applied"), label("Saved")];
    const rows = [row(["Applied"], 1), row(["Saved"], 2), row(["Applied"], 3)];
    expect(mostUsed(rows, labels, " applied ", 5)).toEqual([
      { label: "Saved", count: 1 },
    ]);
  });

  it("returns at most n entries, n defaulting to 5", () => {
    const labels = ["A", "B", "C", "D", "E", "F"].map((l) => label(l));
    const rows = labels.map((def, i) => row([def.label], i));
    const all = mostUsed(rows, labels, "", 6);
    expect(all.map((e) => e.label)).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(mostUsed(rows, labels, "").map((e) => e.label)).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
    ]);
    expect(mostUsed(rows, labels, "", 2).map((e) => e.label)).toEqual([
      "A",
      "B",
    ]);
  });
});
