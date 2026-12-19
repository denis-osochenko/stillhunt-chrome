import { describe, expect, it } from "vitest";
import { contrastRatio, labelColour, toneFromColour, toneKey } from "./tone";
import type { Tone } from "./tone";
import type { CategoryDef, LabelDef } from "./types";

const COLOURS = [
  "#B6D7A8",
  "#FFF2CC",
  "#D9EAD3",
  "#E8EAED",
  "#F4CCCC",
  "#CFE2F3",
  "#000000",
  "#FFFFFF",
  "#FF0000",
  "#00FF00",
  "#0000FF",
  "#FFFF00",
  "#999999",
  "#EA9999",
  "#6AA84F",
];

const tone = (colour: string): Tone => {
  const t = toneFromColour(colour);
  expect(t).not.toBeNull();
  return t as Tone;
};

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const luminance = (hex: string): number => {
  const lin = (v: number) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = rgb(hex);
  return 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);
};

describe("toneFromColour parsing", () => {
  it.each([null, undefined, "", "red", "#12", "#gggggg"])(
    "rejects %s",
    (colour) => {
      expect(toneFromColour(colour)).toBeNull();
    },
  );
  it("parses #ABC and trims surrounding spaces", () => {
    expect(toneFromColour("#ABC")).toEqual(toneFromColour("#aabbcc"));
    expect(toneFromColour(" #aabbcc ")).toEqual(toneFromColour("#aabbcc"));
  });
  it("outputs lower-case #rrggbb", () => {
    const t = tone("#6AA84F");
    for (const side of [t.light, t.dark])
      for (const hex of [side.bg, side.ink, side.dot])
        expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("toneFromColour contrast", () => {
  it.each(COLOURS)("ink and dot read on their pills: %s", (colour) => {
    const t = tone(colour);
    for (const side of [t.light, t.dark]) {
      expect(contrastRatio(side.ink, side.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(side.dot, side.bg)).toBeGreaterThanOrEqual(2.5);
    }
  });
  it.each(COLOURS)("light bg is light, dark bg is dark: %s", (colour) => {
    const t = tone(colour);
    expect(luminance(t.light.bg)).toBeGreaterThan(0.7);
    expect(luminance(t.dark.bg)).toBeLessThan(0.06);
  });
});

describe("toneFromColour hue and grey", () => {
  const greatest = (hex: string): number => {
    const [r, g, b] = rgb(hex);
    return Math.max(r, g, b);
  };
  it("keeps the hue: red stays red, blue stays blue, green stays green", () => {
    const redDot = rgb(tone("#FF0000").light.dot);
    expect(redDot[0]).toBe(greatest(tone("#FF0000").light.dot));
    const blueDot = rgb(tone("#0000FF").light.dot);
    expect(blueDot[2]).toBe(greatest(tone("#0000FF").light.dot));
    const greenDot = rgb(tone("#6AA84F").light.dot);
    expect(greenDot[1]).toBe(greatest(tone("#6AA84F").light.dot));
  });
  it("greys stay grey", () => {
    const t = tone("#999999");
    for (const side of [t.light, t.dark])
      for (const hex of [side.bg, side.ink, side.dot]) {
        const [r, g, b] = rgb(hex);
        expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(2);
      }
  });
});

describe("toneFromColour near-grey", () => {
  const sat = (hex: string): number => {
    const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max === min) return 0;
    const l = (max + min) / 2;
    const d = max - min;
    return (l > 0.5 ? d / (2 - max - min) : d / (max + min)) * 100;
  };
  it("keeps #E8EAED grey: HSL saturation <= 15 and contrast floors hold", () => {
    const t = tone("#E8EAED");
    for (const side of [t.light, t.dark]) {
      expect(sat(side.ink)).toBeLessThanOrEqual(15);
      expect(sat(side.dot)).toBeLessThanOrEqual(15);
      expect(contrastRatio(side.ink, side.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(side.dot, side.bg)).toBeGreaterThanOrEqual(2.5);
    }
  });
  it("never raises a pale colour's saturation above its own", () => {
    const own = sat("#E8EAED");
    const t = tone("#E8EAED");
    expect(sat(t.light.ink)).toBeLessThanOrEqual(own + 1);
    expect(sat(t.dark.dot)).toBeLessThanOrEqual(own + 1);
  });
});

describe("contrastRatio", () => {
  it("black on white is 21 and the ratio is symmetric", () => {
    expect(contrastRatio("#000000", "#ffffff").toFixed(2)).toBe("21.00");
    expect(contrastRatio("#123456", "#abcdef")).toBe(
      contrastRatio("#abcdef", "#123456"),
    );
  });
});

const LABELS: LabelDef[] = [
  { label: "Applied", category: "In progress" },
  { label: "Phone screen", category: "In progress" },
  { label: "Offer", category: "" },
  { label: "Rejected", category: "Closed" },
];
const CATEGORIES: CategoryDef[] = [
  { name: "In Progress", color: "#FFF2CC", meaning: "active pipeline" },
  { name: "Closed", color: null, meaning: "no longer active" },
];

describe("labelColour", () => {
  it("finds the category colour through fold", () => {
    expect(labelColour(LABELS, CATEGORIES, "applied")).toBe("#FFF2CC");
    expect(labelColour(LABELS, CATEGORIES, "  PHONE  SCREEN ")).toBe("#FFF2CC");
  });
  it("returns null for empty labels and uncoloured categories", () => {
    expect(labelColour(LABELS, CATEGORIES, "")).toBeNull();
    expect(labelColour(LABELS, CATEGORIES, "Rejected")).toBeNull();
  });
  it("colours unknown, uncategorised and bad-category labels as In progress", () => {
    const labels = [...LABELS, { label: "Odd", category: "Nowhere" }];
    expect(labelColour(labels, CATEGORIES, "Ghost")).toBe("#FFF2CC");
    expect(labelColour(labels, CATEGORIES, "Offer")).toBe("#FFF2CC");
    expect(labelColour(labels, CATEGORIES, "Odd")).toBe("#FFF2CC");
  });
  it("has no fallback colour without an In progress category", () => {
    const cats = CATEGORIES.filter((c) => c.name !== "In Progress");
    expect(labelColour(LABELS, cats, "Ghost")).toBeNull();
  });
});

describe("toneKey", () => {
  it("folds like labelColour: case and spacing", () => {
    expect(toneKey("  Applied ")).toBe(toneKey("applied"));
    expect(toneKey("")).toBe("");
  });
});
