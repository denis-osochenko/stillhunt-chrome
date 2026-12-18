import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "../../../tracker/categories";
import { SEED_LABELS } from "../../../tracker/labels";
import { labelCategory } from "../../../tracker/tone";
import type {
  CategoryDef,
  LabelDef,
  TrackerRow,
  TrackerSchema,
} from "../../../tracker/types";
import { boardOrder, columnOf } from "./columns";

const cat = (name: string, color: string | null = null): CategoryDef => ({
  name,
  color,
  meaning: "",
});

const label = (l: string, category = ""): LabelDef => ({ label: l, category });

const schema = (
  labels: LabelDef[],
  categories: CategoryDef[],
  settings?: TrackerSchema["settings"],
): TrackerSchema => ({
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels,
  categories,
  ...(settings === undefined ? {} : { settings }),
});

const row = (status: string[], n = 0): TrackerRow => ({
  ref: { key: `k${n}`, rowNumber: n + 2 },
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

const seedCategories = (): CategoryDef[] => [
  cat("Saved", "#FFF2CC"),
  cat("Applied"),
  cat("In progress", "#D9EAD3"),
  cat("Offer", "#B6D7A8"),
  cat("Closed", "#E8EAED"),
];

describe("boardOrder", () => {
  it("maps the Board columns setting to category definitions", () => {
    const s = schema([], seedCategories(), {
      boardColumns: "Closed, Saved, In progress",
    });
    // Unlisted categories (Applied, Offer) go before the last listed one.
    expect(boardOrder(s).map((c) => c.name)).toEqual([
      "Closed",
      "Saved",
      "Applied",
      "Offer",
      "In progress",
    ]);
  });

  it("a missing setting row resolves the seed list", () => {
    const s = schema([], seedCategories(), {});
    expect(boardOrder(s).map((c) => c.name)).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
  });

  it("an empty setting row gives the Categories order", () => {
    const s = schema([], seedCategories(), { boardColumns: "" });
    expect(boardOrder(s).map((c) => c.name)).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
  });
});

describe("columnOf", () => {
  const s = schema(
    [
      label("Saved", "Saved"),
      label("Applied", "Applied"),
      label("Tech interview", "In progress"),
      label("Offer", "Offer"),
      label("Rejected", "Closed"),
      label("Mystery"),
    ],
    seedCategories(),
  );
  const order = boardOrder(s);

  it("returns the category of the current label", () => {
    expect(columnOf(row(["Applied"]), s, order)).toBe("Applied");
    expect(columnOf(row(["Saved", "Tech interview"]), s, order)).toBe(
      "In progress",
    );
  });

  it("matches labels and categories by fold", () => {
    expect(columnOf(row(["  tech INTERVIEW "]), s, order)).toBe("In progress");
    const renamed = schema(
      [label("Applied", "applied  stage")],
      [cat("Applied Stage")],
    );
    expect(columnOf(row(["Applied"]), renamed, boardOrder(renamed))).toBe(
      "Applied Stage",
    );
  });

  it("an unknown label falls back to In progress", () => {
    expect(columnOf(row(["Ghost"]), s, order)).toBe("In progress");
  });

  it("a label without a category falls back to In progress", () => {
    expect(columnOf(row(["Mystery"]), s, order)).toBe("In progress");
  });

  it("an empty status is the No status column", () => {
    expect(columnOf(row([]), s, order)).toBe("");
    expect(columnOf(row([""]), s, order)).toBe("");
    expect(columnOf(row(["   "]), s, order)).toBe("");
  });

  it("an unknown label without an In progress category is No status", () => {
    const noFallback = schema(
      [label("Mystery"), label("Saved", "Saved")],
      [cat("Saved")],
    );
    const noFallbackOrder = boardOrder(noFallback);
    expect(columnOf(row(["Mystery"]), noFallback, noFallbackOrder)).toBe("");
    expect(columnOf(row(["Saved"]), noFallback, noFallbackOrder)).toBe("Saved");
  });

  it("an In progress category matched by fold gets the fallback", () => {
    const odd = schema([label("Mystery")], [cat("IN  PROGRESS")]);
    expect(columnOf(row(["Mystery"]), odd, boardOrder(odd))).toBe(
      "IN  PROGRESS",
    );
  });

  it("a valid category missing from the order falls back too", () => {
    const withoutApplied = order.filter((c) => c.name !== "Applied");
    expect(columnOf(row(["Applied"]), s, withoutApplied)).toBe("In progress");
  });

  it("columnOf agrees with labelCategory", () => {
    const s = schema([...SEED_LABELS, label("Bare")], [...SEED_CATEGORIES]);
    const order = [...s.categories];
    const names = [...SEED_LABELS.map((d) => d.label), "Bare", "Nope"];
    for (const name of names) {
      const expected = labelCategory(s.labels, s.categories, name)?.name ?? "";
      expect(columnOf(row([name]), s, order), name).toBe(expected);
    }
  });
});
