import { describe, expect, it } from "vitest";
import { ageText, cardAge, countText } from "./format";

const LOADED = new Date(2026, 11, 18, 14, 5).getTime();

describe("format", () => {
  it("count text", () => {
    expect(countText(47, 47, false, LOADED)).toBe("47 jobs · 14:05");
    expect(countText(31, 47, true, LOADED)).toBe("31 of 47 jobs · 14:05");
    expect(countText(1, 1, false, null)).toBe("1 job");
  });
  it("clamps a negative age to 0", () => {
    expect(ageText(-3)).toBe("today");
    expect(ageText(1)).toBe("1d");
    expect(ageText(null)).toBe("");
    const card = { ageDays: -4, stale: true, pending: null } as never;
    expect(cardAge(card).text).toBe("⚠ 0d");
  });
});
