import { describe, expect, it } from "vitest";

import { INDEXED, applyTint, resolveColour } from "./colours";

function channelsOf(hex: string): number[] {
  return [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((part) =>
    Number.parseInt(part, 16),
  );
}

function maxChannelDiff(actual: string | null, expected: string): number {
  const a = channelsOf(actual ?? "");
  const e = channelsOf(expected);
  return Math.max(
    Math.abs((a[0] ?? 0) - (e[0] ?? 0)),
    Math.abs((a[1] ?? 0) - (e[1] ?? 0)),
    Math.abs((a[2] ?? 0) - (e[2] ?? 0)),
  );
}

describe("resolveColour", () => {
  it("reads an 8-digit rgb as AARRGGBB and ignores the alpha", () => {
    expect(resolveColour({ rgb: "FFB6D7A8" })).toBe("#B6D7A8");
  });

  it("accepts bare and #-prefixed rgb in any case", () => {
    expect(resolveColour({ rgb: "b6d7a8" })).toBe("#B6D7A8");
    expect(resolveColour({ rgb: "#ff0000" })).toBe("#FF0000");
  });

  it("falls back to the theme when rgb names no colour", () => {
    expect(resolveColour({ rgb: "zzz", theme: 4 })).toBe("#4472C4");
  });

  it("resolves theme indexes and rejects out-of-range ones", () => {
    expect(resolveColour({ theme: 0 })).toBe("#FFFFFF");
    expect(resolveColour({ theme: 99 })).toBeNull();
  });

  it("resolves legacy palette indexes and rejects out-of-range ones", () => {
    expect(resolveColour({ indexed: 10 })).toBe("#FF0000");
    expect(resolveColour({ indexed: 64 })).toBeNull();
  });

  it("returns null when the reference names no colour", () => {
    expect(resolveColour({})).toBeNull();
  });

  it("uses a custom theme list when one is given", () => {
    expect(resolveColour({ theme: 1 }, ["#111111", "#222222"])).toBe("#222222");
  });

  it("tints the resolved colour", () => {
    expect(resolveColour({ theme: 0, tint: -0.149998474074526 })).toBe(
      "#D9D9D9",
    );
  });

  it("clamps tint to -1..1", () => {
    expect(resolveColour({ rgb: "#4472C4", tint: 5 })).toBe("#FFFFFF");
  });
});

describe("INDEXED", () => {
  it("holds the 64 legacy palette colours", () => {
    expect(INDEXED).toHaveLength(64);
    expect(INDEXED[22]).toBe("#C0C0C0");
    expect(INDEXED[63]).toBe("#333333");
  });
});

describe("applyTint", () => {
  it("moves black and white to mid grey", () => {
    expect(applyTint("#000000", 0.5)).toBe("#808080");
    expect(applyTint("#FFFFFF", -0.5)).toBe("#808080");
  });

  it("leaves the colour alone at tint 0", () => {
    expect(applyTint("#4472C4", 0)).toBe("#4472C4");
  });

  it("saturates at tint -1 and 1", () => {
    expect(applyTint("#4472C4", 1)).toBe("#FFFFFF");
    expect(applyTint("#4472C4", -1)).toBe("#000000");
  });

  it("matches Excel's tinted accents within 2 per channel", () => {
    expect(
      maxChannelDiff(resolveColour({ theme: 4, tint: 0.6 }), "#B4C7E7"),
    ).toBeLessThanOrEqual(2);
    expect(
      maxChannelDiff(resolveColour({ theme: 9, tint: 0.8 }), "#E2F0D9"),
    ).toBeLessThanOrEqual(2);
  });

  it.each([
    [{ rgb: "FF0000", theme: 4 }, "#FF0000"],
    [{ theme: 4, indexed: 10 }, "#4472C4"],
    [{ indexed: 65 }, null],
    [{ indexed: 10, tint: -0.5 }, "#800000"],
    [{ rgb: "#4472C4", tint: -5 }, "#000000"],
  ])("resolves %o to %s", (ref, expected) => {
    expect(resolveColour(ref)).toBe(expected);
  });

  it("takes only real colours from a workbook's theme", () => {
    expect(resolveColour({ theme: 0, tint: 0.5 }, [""])).toBeNull();
    expect(resolveColour({ theme: 0 }, ["ffffff"])).toBe("#FFFFFF");
  });
});
