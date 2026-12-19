import { describe, expect, it } from "vitest";
import { ageText, cardAge } from "./card-text";

describe("card-text", () => {
  it("clamps a negative age to 0", () => {
    expect(ageText(-3)).toBe("today");
    expect(ageText(1)).toBe("1d");
    expect(ageText(null)).toBe("");
    const card = { ageDays: -4, stale: true, pending: null } as never;
    expect(cardAge(card).text).toBe("⚠ 0d");
  });
});
