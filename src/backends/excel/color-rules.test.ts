import { describe, expect, it } from "vitest";
import type { RuleSpec } from "@/tracker/colors";
import { must } from "@@/test/helpers/must";
import { makeXlsx } from "@@/test/helpers/xlsx";
import { ourRuleCount, updateColorRules } from "./color-rules";
import { Workbook } from "./workbook";

const spec = (color: string, label = "a"): RuleSpec => ({
  kind: "category",
  category: "c",
  labels: [label],
  color,
});
const OLD = 'AND(N("stillhunt:v1")=0,ROW()&lt;1)';
const rule = (formula: string, priority: number): string =>
  `<conditionalFormatting sqref="A2:B9"><cfRule type="expression" priority="${priority}"><formula>${formula}</formula></cfRule></conditionalFormatting>`;

async function make(after = "") {
  const wb = await Workbook.open(
    await makeXlsx({ tabs: [{ name: "T", rows: [["a", "b"]], after }] }),
  );
  const sheet = must(wb.sheet("T"));
  const priorities = () =>
    [...sheet.root.descendants("cfRule")]
      .map((r): [number, string] => [
        r.int("priority") ?? 0,
        (r.first("formula")?.text() ?? "").slice(0, 5),
      ])
      .sort((a, b) => a[0] - b[0]);
  return { wb, sheet, priorities };
}

describe("updateColorRules", () => {
  it("writes the rules once", async () => {
    const { wb, sheet } = await make();
    updateColorRules(wb, sheet, [spec("#112233")], 1, 2);
    expect(ourRuleCount(sheet)).toBe(1);
    const xml = sheet.root.toString();
    expect(xml).toContain('sqref="A1:B1048576"');
    updateColorRules(wb, sheet, [spec("#112233")], 1, 2);
    expect(sheet.root.toString()).toBe(xml);
    updateColorRules(wb, sheet, [], 1, 2);
    expect(sheet.root.toString()).not.toContain("conditionalFormatting");
  });

  it.each([
    ["a colour", [spec("#445566")], 1, 2],
    ["a label", [spec("#112233", "b")], 1, 2],
    ["the status column", [spec("#112233")], 0, 2],
    ["the width", [spec("#112233")], 1, 3],
  ] as const)(
    "rewrites them after a change of %s",
    async (_, specs, col, w) => {
      const { wb, sheet } = await make();
      updateColorRules(wb, sheet, [spec("#112233")], 1, 2);
      const before = sheet.root.toString();
      updateColorRules(wb, sheet, specs, col, w);
      expect(sheet.root.toString()).not.toBe(before);
      expect(ourRuleCount(sheet)).toBe(1);
    },
  );

  it("leaves out a rule with more labels than Excel can take", async () => {
    const { wb, sheet } = await make();
    const specs = [spec("#112233", "x".repeat(9000)), spec("#445566")];
    updateColorRules(wb, sheet, specs, 1, 2);
    expect(ourRuleCount(sheet)).toBe(1);
    const xml = sheet.root.toString();
    updateColorRules(wb, sheet, specs, 1, 2);
    expect(sheet.root.toString()).toBe(xml);
  });

  it("keeps the place ours had between the user's rules", async () => {
    const { wb, sheet, priorities } = await make(
      rule("$A2=1", 1) + rule(OLD, 2) + rule("$B2=1", 3),
    );
    updateColorRules(wb, sheet, [spec("#111111"), spec("#222222")], 1, 2);
    expect(priorities()).toEqual([
      [1, "$A2=1"],
      [2, "AND(N"],
      [3, "AND(N"],
      [4, "$B2=1"],
    ]);
  });
});
