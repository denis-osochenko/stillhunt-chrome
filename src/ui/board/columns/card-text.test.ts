import { describe, expect, it } from "vitest";
import { ageText, cardAge, duplicateTip } from "./card-text";

describe("card-text", () => {
  it("clamps a negative age to 0", () => {
    expect(ageText(-3)).toBe("today");
    expect(ageText(1)).toBe("1d");
    expect(ageText(null)).toBe("");
    const card = { ageDays: -4, stale: true, pending: null } as never;
    expect(cardAge(card).text).toBe("⚠ 0d");
  });

  it("the duplicate tip speaks of the sheet or of the file (PRD §8.2)", () => {
    expect(duplicateTip(false)).toBe(
      "Two rows share this company and title. Edit one of them in the sheet.",
    );
    expect(duplicateTip(true)).toBe(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
  });
});
