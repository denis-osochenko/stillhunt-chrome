import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "./categories";
import { SEED_LABELS, categoryOf, cleanLabel, validateLabel } from "./labels";

describe("labels", () => {
  it("has the 16 seed labels with their categories", () => {
    expect(SEED_LABELS).toHaveLength(16);
    const by = (c: string) =>
      SEED_LABELS.filter((l) => l.category === c).map((l) => l.label);
    expect(by("Saved")).toEqual(["Saved"]);
    expect(by("Applied")).toEqual(["Applied", "Contacted by Recruiter"]);
    expect(by("In progress")).toEqual([
      "Recruiter screen",
      "HR screening",
      "Tech interview",
      "Take-home",
      "Final interview",
      "References",
    ]);
    expect(by("Offer")).toEqual(["Offer", "Accepted"]);
    expect(by("Closed")).toEqual([
      "Rejected",
      "Withdrawn",
      "No response",
      "Offer declined",
      "Position closed",
    ]);
    const names = SEED_CATEGORIES.map((c) => c.name);
    expect(SEED_LABELS.every((l) => names.includes(l.category))).toBe(true);
  });

  it("categoryOf is case-insensitive; unknown or uncategorised gives undefined", () => {
    expect(categoryOf("tech interview", SEED_LABELS)).toBe("In progress");
    expect(categoryOf("  REJECTED ", SEED_LABELS)).toBe("Closed");
    expect(categoryOf("Coffee chat", SEED_LABELS)).toBeUndefined();
    expect(
      categoryOf("Ghosted", [{ label: "Ghosted", category: "" }]),
    ).toBeUndefined();
  });

  it("validateLabel", () => {
    expect(validateLabel("a, b")).toEqual(expect.any(String));
    expect(validateLabel("A;B")).toEqual(expect.any(String));
    expect(validateLabel("A\nB")).toEqual(expect.any(String));
    expect(validateLabel("  ")).toEqual(expect.any(String));
    expect(validateLabel("Phone call")).toBeNull();
  });

  it("a label with nothing to see in it is empty", () => {
    expect(validateLabel("\u200B")).toBe("Label cannot be empty.");
    expect(validateLabel("\u00A0 \u00AD")).toBe("Label cannot be empty.");
  });

  it("cleanLabel trims and makes runs of spaces one, and keeps the capitals", () => {
    expect(cleanLabel("  Phone \t  SCREEN ")).toBe("Phone SCREEN");
  });

  it("cleanLabel leaves out characters nobody can see or type, as copied from a PDF", () => {
    expect(cleanLabel("Phone inter\u0002view")).toBe("Phone interview");
    expect(cleanLabel("Pair \u0000 \u001b\u0085coding\ufffe")).toBe(
      "Pair coding",
    );
    expect(cleanLabel("Half \ud83d")).toBe("Half");
    expect(cleanLabel("\u0002")).toBe("");
    // Joined emoji and half-spaces stay whole.
    expect(cleanLabel("👩‍💻 می‌خواهم")).toBe("👩‍💻 می‌خواهم");
  });
});
