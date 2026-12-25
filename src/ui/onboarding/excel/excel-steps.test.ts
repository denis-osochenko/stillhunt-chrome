import { describe, expect, it } from "vitest";
import { snap } from "@@/test/helpers/onboarding";
import { fileBase, knownFile } from "./excel-steps";

describe("excel-steps fileBase", () => {
  it.each([
    ["Jobs", "Jobs"],
    [" Jobs.xlsx ", "Jobs"],
    ["Jobs .XLSX", "Jobs"],
    ["Jobs.xlsx.bak", "Jobs.xlsx.bak"],
    [".xlsx", ""],
    ["  ", ""],
  ])("turns %j into %j", (typed, base) => expect(fileBase(typed)).toBe(base));
});

describe("excel-steps knownFile", () => {
  const source = { id: "f1", name: "Jobs.xlsx" };

  it("names the file this computer never opened", () => {
    const error = { code: "FileNotHere" as const, message: "not here" };
    expect(knownFile(snap({ backend: "excel", source, error }))).toEqual(
      source,
    );
  });

  it("is nothing for any other tracker", () => {
    expect(knownFile(null)).toBeUndefined();
    expect(knownFile(snap({ backend: "excel", source }))).toBeUndefined();
  });
});
