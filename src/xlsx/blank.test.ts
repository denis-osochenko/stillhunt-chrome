import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { blankPackage } from "./blank";
import { openWorkbook } from "./workbook";

describe("blankPackage", () => {
  it("is a workbook of empty tabs in the given order", async () => {
    const wb = await openWorkbook(await blankPackage(["One", "Two"]));
    expect(wb.sheets.map((s) => [s.name, s.kind])).toEqual([
      ["One", "worksheet"],
      ["Two", "worksheet"],
    ]);
    expect(wb.worksheet(must(wb.sheets[0])).grid()).toEqual([]);
    expect(wb.styles.items("cellXfs")).toHaveLength(1);
    expect(wb.changed()).toBe(false);
  });
});
