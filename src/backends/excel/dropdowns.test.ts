import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { makeXlsx } from "@@/test/helpers/xlsx";
import { DropdownList } from "./dropdowns";
import { Workbook } from "./workbook";

async function make(after: string, names = ["Label", "A", "B"]) {
  const wb = await Workbook.open(
    await makeXlsx({
      tabs: [
        { name: "Main", rows: [["x"]], after },
        { name: "My names", rows: names.map((n) => [n]) },
      ],
    }),
  );
  const sheet = must(wb.sheet("Main"));
  const list = new DropdownList(wb, sheet, 3, must(wb.sheet("My names")));
  return { wb, sheet, list, xml: () => sheet.root.toString() };
}
const rule = (sqref: string, source: string, type = "list"): string =>
  `<dataValidations count="1"><dataValidation type="${type}" sqref="${sqref}"><formula1>${source}</formula1></dataValidation></dataValidations>`;
/** How Excel itself saves a list that is on another tab. */
const excelRule = (source: string): string =>
  `<extLst><ext uri="u"><x14:dataValidations xmlns:x14="x" xmlns:xm="m" count="1"><x14:dataValidation type="list" allowBlank="1"><x14:formula1><xm:f>${source}</xm:f></x14:formula1><xm:sqref>D2:D5000</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>`;

describe("DropdownList", () => {
  it("adds a list of the names in use and removes it again", async () => {
    const { list, xml } = await make("");
    expect(list.exists()).toBe(false);
    list.add();
    expect(list.exists()).toBe(true);
    expect(xml()).toContain("<formula1>'My names'!$A$2:$A$3</formula1>");
    list.remove();
    expect(xml()).not.toContain("dataValidation");
  });

  it("knows its own list also as Excel saves it", async () => {
    const { list, xml } = await make(excelRule("'My names'!$A$2:$A$2"));
    expect(list.exists()).toBe(true);
    list.repair();
    expect(xml()).toContain("<xm:f>'My names'!$A$2:$A$3</xm:f>");
    list.remove();
    expect(xml()).not.toContain("extLst");
  });

  it("repairs a source that drifted and leaves a longer one", async () => {
    const drifted = await make(rule("D2:D9", "'My names'!$A$3:$A$3"));
    drifted.list.repair();
    expect(drifted.xml()).toContain("$A$2:$A$3");
    const longer = await make(rule("D2:D9", "'My names'!$A$2:$A$999"));
    longer.list.repair();
    expect(longer.xml()).toContain("$A$2:$A$999");
  });

  it("reaches the last row again when the jobs outgrow it", async () => {
    const { list, sheet, xml } = await make(
      rule("D2:D9", "'My names'!$A$2:$A$3"),
    );
    sheet.ensureCell(12, 0);
    list.repair();
    expect(xml()).toContain('sqref="D2:D5000"');
  });

  it("never touches the user's own rules", async () => {
    for (const after of [
      rule("D2:D9", "Other!$A$2:$A$3"),
      rule("D2:D9", '"Yes,No"'),
      rule("D2:D9", "1", "whole"),
    ]) {
      const { list, xml, wb } = await make(after);
      expect(list.exists()).toBe(true);
      list.repair();
      list.remove();
      expect(xml()).toContain(after);
      expect(wb.pkg.dirty).toBe(false);
    }
    const elsewhere = await make(rule("A2:C9 E2", "1", "whole"));
    expect(elsewhere.list.exists()).toBe(false);
  });
});
