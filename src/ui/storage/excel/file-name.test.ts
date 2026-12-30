import { expect, it } from "vitest";
import { fileBase, suggestedFileName } from "./file-name";

it.each([
  ["Job tracker 2026-12", "Job tracker 2026-12.xlsx"],
  ["  Jobs  ", "Jobs.xlsx"],
  ["Jobs.xlsx", "Jobs.xlsx"],
  ["Jobs.XLSX ", "Jobs.xlsx"],
  ['a/b\\c:d*e?f"g<h>i|j', "a-b-c-d-e-f-g-h-i-j.xlsx"],
  ["a\u0000b\nc", "a-b-c.xlsx"],
  ["Jobs. . .", "Jobs.xlsx"],
  ["v1.2", "v1.2.xlsx"],
  ["Lebensläufe 日本", "Lebensläufe 日本.xlsx"],
  ["x".repeat(300), `${"x".repeat(200)}.xlsx`],
])("%j is proposed as %j", (typed, name) => {
  expect(suggestedFileName(typed)).toBe(name);
});

it("nothing is left of a blank name", () => {
  for (const typed of ["", "  ", ".", ". .", ".xlsx"])
    expect(fileBase(typed), typed).toBe("");
});
