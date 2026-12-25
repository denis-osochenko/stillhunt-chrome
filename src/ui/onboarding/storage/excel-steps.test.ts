import { describe, expect, it } from "vitest";
import { refusalText, suggestedName } from "./excel-steps";

describe("suggestedName", () => {
  it.each([
    ["Job tracker 2026-12", "Job tracker 2026-12.xlsx"],
    ["  Jobs.xlsx ", "Jobs.xlsx"],
    ['a\\b/c:d*e?f"g<h>i|j\u0007k', "a-b-c-d-e-f-g-h-i-j-k.xlsx"],
    ["jobs. . ", "jobs.xlsx"],
    ["", ""],
    ["  .XLSX", ""],
    ["...", ""],
  ])("turns %j into %j", (typed, name) => {
    expect(suggestedName(typed)).toBe(name);
  });
});

describe("refusalText", () => {
  it("falls back to the message, or to the name", () => {
    expect(refusalText({ message: "Can't use it" }, "a")).toBe("Can't use it.");
    expect(refusalText({}, "a.xlsx")).toBe("“a.xlsx” can't be used.");
    expect(refusalText({ file: { reason: "unsupported" } }, "a")).toContain(
      "contains content,",
    );
  });
});
