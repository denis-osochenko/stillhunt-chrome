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

  it("counts on past a data bar, whose second half in the extension list has no priority", async () => {
    // As Excel writes it: the two halves belong together by id.
    const bar =
      '<conditionalFormatting sqref="B2:B9"><cfRule type="dataBar" priority="4"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule></conditionalFormatting>';
    const half =
      '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="x14" xmlns:xm="xm"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{A}"><x14:dataBar/></x14:cfRule><xm:sqref>B2:B9</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>';
    const specs = [spec("#111111"), spec("#222222")];
    for (const [rules, wanted] of [
      [bar, [4, 5, 6]],
      [rule(OLD, 1) + bar, [1, 2, 4]],
    ] as const) {
      const { wb, sheet } = await make(rules + half);
      updateColorRules(wb, sheet, specs, 1, 2);
      const all = [...sheet.root.descendants("cfRule")];
      const given = all.flatMap((r) => r.int("priority") ?? []);
      expect(given.sort((a, b) => a - b)).toEqual(wanted);
      // The user's half is as it was.
      expect(sheet.root.toString()).toContain(half.slice(8, -9));
    }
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
