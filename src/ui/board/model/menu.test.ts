import { describe, expect, it } from "vitest";
import type {
  CategoryDef,
  LabelDef,
  TrackerRow,
  TrackerSchema,
} from "../../../tracker/types";
import { allStatuses, mostUsed } from "./menu";

const row = (status: string[], n = 0): TrackerRow => ({
  ref: { key: `k${n}`, rowNumber: n + 2 },
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

const label = (l: string, category = ""): LabelDef => ({ label: l, category });

const category = (name: string): CategoryDef => ({
  name,
  color: null,
  meaning: "",
});

const schema = (
  labels: LabelDef[],
  categories: CategoryDef[],
): TrackerSchema => ({
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels,
  categories,
});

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

describe("allStatuses", () => {
  const cats = [category("In progress"), category("Applied")];
  const labels = [
    label("Interview", "In progress"),
    label("Applied", "Applied"),
    label("Offer", "in  PROGRESS"),
    label("Rejected", "Nope"),
    label("Saved"),
  ];
  const s = schema(labels, cats);

  it("groups in board order, labels in Statuses order, category in its schema spelling", () => {
    expect(allStatuses(s, ["Applied", "IN  progress"])).toEqual([
      { category: "Applied", labels: ["Applied"] },
      {
        category: "In progress",
        labels: ["Interview", "Offer", "Rejected", "Saved"],
      },
    ]);
  });

  it("labels with an empty or unknown category join In progress", () => {
    const groups = allStatuses(s, ["Applied", "In progress"]);
    expect(groups.find((g) => g.category === "In progress")?.labels).toEqual([
      "Interview",
      "Offer",
      "Rejected",
      "Saved",
    ]);
    expect(groups.some((g) => g.category === "No category")).toBe(false);
  });

  it("No category remains when the sheet has no In progress category", () => {
    const noFallback = schema(labels, [category("Applied")]);
    expect(allStatuses(noFallback, ["Applied"])).toEqual([
      { category: "Applied", labels: ["Applied"] },
      {
        category: "No category",
        labels: ["Interview", "Offer", "Rejected", "Saved"],
      },
    ]);
  });

  it("drops empty groups and groups for names that are not categories", () => {
    expect(
      allStatuses(s, ["Saved", "Applied", "Ghost", "In progress"]),
    ).toEqual([
      { category: "Applied", labels: ["Applied"] },
      {
        category: "In progress",
        labels: ["Interview", "Offer", "Rejected", "Saved"],
      },
    ]);
  });

  it("leaves out labels whose valid category is not in the order", () => {
    // boardOrder lists every category, so this cannot happen in the app; labels
    // that fall back to In progress leave too while it is not in the order.
    expect(allStatuses(s, ["Applied"])).toEqual([
      { category: "Applied", labels: ["Applied"] },
    ]);
  });
});
