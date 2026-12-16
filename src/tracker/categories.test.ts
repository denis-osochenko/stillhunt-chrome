import { describe, expect, it } from "vitest";
import type { Cell } from "./parse";
import {
  CATEGORIES_TITLE,
  categoriesTable,
  SEED_CATEGORIES,
  normalizeHex,
  parseCategories,
  categoriesNamesTable,
  rgbToHex,
} from "./categories";

describe("CATEGORIES_TITLE", () => {
  it("is Categories", () => {
    expect(CATEGORIES_TITLE).toBe("Categories");
  });
});

describe("SEED_CATEGORIES", () => {
  it("has the documented seed", () => {
    expect(SEED_CATEGORIES).toEqual([
      {
        name: "Offer",
        color: "#B6D7A8",
        meaning: "Got an offer, or accepted one. Congrats!",
      },
      {
        name: "Saved",
        color: "#FFF2CC",
        meaning: "Saved for later, not applied yet",
      },
      { name: "Applied", color: null, meaning: "Applied, waiting for a reply" },
      {
        name: "In progress",
        color: "#D9EAD3",
        meaning: "Screens, interviews or any other step underway",
      },
      {
        name: "Closed",
        color: "#E8EAED",
        meaning: "Ended without a hire, for any reason",
      },
    ]);
  });
});

describe("normalizeHex", () => {
  it("uppercases a valid #RRGGBB", () => {
    expect(normalizeHex("#fce8b2")).toBe("#FCE8B2");
  });

  it("expands #RGB and trims", () => {
    expect(normalizeHex(" #abc ")).toBe("#AABBCC");
  });

  it("rejects invalid values", () => {
    expect(normalizeHex("FCE8B2")).toBeNull();
    expect(normalizeHex("#12345")).toBeNull();
    expect(normalizeHex("")).toBeNull();
    expect(normalizeHex("#ggg")).toBeNull();
  });
});

describe("parseCategories", () => {
  const H: Cell[] = ["Category", "Color", "Meaning"];

  it("returns [] for an empty or header-only table", () => {
    expect(parseCategories([])).toEqual([]);
    expect(parseCategories([H])).toEqual([]);
  });

  it("skips empty and duplicate names, first wins, normalizes colour", () => {
    expect(
      parseCategories([
        H,
        ["Interviewing", "#abc", "x"],
        ["", "#111111", "some meaning"],
      ]),
    ).toEqual([{ name: "Interviewing", color: "#AABBCC", meaning: "x" }]);
  });

  it("keeps tab order and own spelling; duplicates collapse inner spaces", () => {
    const r = parseCategories([
      H,
      ["Zed", "", ""],
      ["  In  progress ", "#123456", "m"],
      ["in progress", "#000000", "n"],
    ]);
    expect(r.map((c) => c.name)).toEqual(["Zed", "In  progress"]);
    expect(r[1]).toEqual({
      name: "In  progress",
      color: "#123456",
      meaning: "m",
    });
  });

  it("invalid, blank, numeric colour or missing cell gives null", () => {
    const r = parseCategories([
      H,
      ["A", "grey", ""],
      ["B", "", ""],
      ["C", 123, ""],
      ["D"],
    ]);
    expect(r.map((c) => c.color)).toEqual([null, null, null, null]);
    expect(r.map((c) => c.meaning)).toEqual(["", "", "", ""]);
  });

  it("ignores rows whose name cell is null", () => {
    expect(parseCategories([H, [null, "#000000"]])).toEqual([]);
  });

  it("round-trips through categoriesTable", () => {
    expect(parseCategories(categoriesTable(SEED_CATEGORIES))).toEqual(
      SEED_CATEGORIES,
    );
  });
});

describe("categoriesTable", () => {
  it("renders header, names, colours and meanings", () => {
    expect(categoriesTable(SEED_CATEGORIES)).toEqual([
      ["Category", "Color", "Meaning"],
      ["Offer", "#B6D7A8", "Got an offer, or accepted one. Congrats!"],
      ["Saved", "#FFF2CC", "Saved for later, not applied yet"],
      ["Applied", "", "Applied, waiting for a reply"],
      [
        "In progress",
        "#D9EAD3",
        "Screens, interviews or any other step underway",
      ],
      ["Closed", "#E8EAED", "Ended without a hire, for any reason"],
    ]);
  });
});

describe("categoriesNamesTable", () => {
  it("has the header, seed names and meanings, blank colours", () => {
    expect(categoriesNamesTable()).toEqual([
      ["Category", "Color", "Meaning"],
      ["Offer", "", "Got an offer, or accepted one. Congrats!"],
      ["Saved", "", "Saved for later, not applied yet"],
      ["Applied", "", "Applied, waiting for a reply"],
      ["In progress", "", "Screens, interviews or any other step underway"],
      ["Closed", "", "Ended without a hire, for any reason"],
    ]);
  });
});

describe("rgbToHex", () => {
  it("returns null for an absent object and for white", () => {
    expect(rgbToHex(undefined)).toBeNull();
    expect(rgbToHex({ red: 1, green: 1, blue: 1 })).toBeNull();
  });

  it("rounds channels to uppercase #RRGGBB", () => {
    expect(rgbToHex({ red: 0.988, green: 0.91, blue: 0.698 })).toBe("#FCE8B2");
  });

  it("counts omitted channels as 0", () => {
    expect(rgbToHex({})).toBe("#000000");
  });
});
