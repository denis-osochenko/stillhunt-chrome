import { describe, expect, it } from "vitest";
import { rawBook } from "@@/test/helpers/workbook";
import { MAX_ROW } from "./a1";
import {
  addDropdown,
  dropdowns,
  isValidated,
  syncColorRules,
  type ColorRule,
} from "./rules";
import { Workbook } from "./workbook";

const DXFS =
  '<cellXfs count="1"><xf/></cellXfs><dxfs count="1"><dxf><font><b/></font></dxf></dxfs>';
const open = async (after: string) => {
  const book = await Workbook.open(
    rawBook({ sheets: [{ name: "A", after }], styles: DXFS }),
  );
  const [tab] = book.tabs();
  if (!tab) throw new Error("no tab");
  return {
    book,
    sheet: book.sheet(tab),
    xml: () => book.pkg.text("/xl/worksheets/sheet1.xml") ?? "",
  };
};
const area = { r1: 1, c1: 1, r2: MAX_ROW, c2: 3 };
const mine = (f: string) => f.startsWith("OURS");
const wanted: ColorRule[] = [
  { formula: "OURS(1)", color: "#D9EAD3" },
  { formula: "OURS(2)", color: "#FFF2CC" },
];
const rule = (sqref: string, priority: number, formula: string) =>
  `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" dxfId="0" priority="${priority}"><formula>${formula}</formula></cfRule></conditionalFormatting>`;

describe("rules syncColorRules", () => {
  it("writes ours first and keeps the user's, then has nothing to do", async () => {
    const { book, sheet, xml } = await open(
      rule("A2", 1, "USER()") + rule("A3", 2, "OURS(old)"),
    );
    expect(syncColorRules(book, sheet, area, wanted, mine)).toBe(true);
    const rules = [
      ...xml().matchAll(/priority="(\d)"[^>]*><formula>([^<]*)/g),
    ].map((m) => `${m[1]} ${m[2]}`);
    expect(rules.sort()).toEqual(["1 OURS(1)", "2 OURS(2)", "3 USER()"]);
    expect(xml()).toContain('<conditionalFormatting sqref="A1:C1048576">');
    const again = await Workbook.open(await book.save());
    const [tab] = again.tabs();
    if (!tab) throw new Error("no tab");
    expect(syncColorRules(again, again.sheet(tab), area, wanted, mine)).toBe(
      false,
    );
    expect(again.pkg.dirty()).toBe(false);
  });

  it.each([
    ["a new colour", [{ formula: "OURS(1)", color: "#FFFFFF" }, wanted[1]]],
    ["a new rule", [...wanted, { formula: "OURS(3)", color: "#FFFFFF" }]],
    ["one rule less", [wanted[0]]],
    ["no rule", []],
  ])("rewrites them for %s", async (_, next) => {
    const { book, sheet, xml } = await open(rule("A2", 1, "USER()"));
    syncColorRules(book, sheet, area, wanted, mine);
    const rules = next as ColorRule[];
    expect(syncColorRules(book, sheet, area, rules, mine)).toBe(true);
    expect(xml().match(/OURS/g)?.length ?? 0).toBe(rules.length);
    expect(xml()).toContain("USER()");
    expect(syncColorRules(book, sheet, area, rules, mine)).toBe(false);
  });

  it("widens them and moves the priorities of the newer rules too", async () => {
    const { book, sheet, xml } = await open(
      '<extLst><ext><x:conditionalFormatting xmlns:x="urn:x"><x:cfRule type="dataBar" priority="1"/></x:conditionalFormatting></ext></extLst>',
    );
    syncColorRules(book, sheet, area, wanted, mine);
    expect(xml()).toContain('<x:cfRule type="dataBar" priority="3"/>');
    expect(syncColorRules(book, sheet, { ...area, c2: 4 }, wanted, mine)).toBe(
      true,
    );
    expect(xml()).toContain('sqref="A1:D1048576"');
  });
});

const PLAIN =
  '<dataValidations count="2"><dataValidation type="list" sqref="C2:C9"><formula1>S!$A$2:$A$5</formula1></dataValidation><dataValidation type="whole" sqref="D2"><formula1>1</formula1></dataValidation></dataValidations>';
const NEWER =
  '<extLst><ext uri="{1}"><x14:dataValidations xmlns:x14="urn:x14" xmlns:xm="urn:xm" count="1"><x14:dataValidation type="list"><x14:formula1><xm:f>S!$A$2:$A$5</xm:f></x14:formula1><xm:sqref>C2:C9</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>';

describe("rules dropdowns", () => {
  it.each([
    ["plain", PLAIN],
    ["newer", NEWER],
  ])("reads, changes and removes a %s one", async (_, after) => {
    const { sheet, xml } = await open(after);
    const [list, ...more] = dropdowns(sheet);
    expect(more).toEqual([]);
    expect(list?.source).toBe("S!$A$2:$A$5");
    expect(list?.areas).toEqual([{ r1: 2, c1: 3, r2: 9, c2: 3 }]);
    list?.setSource("S!$A$2:$A$6");
    list?.setAreas([{ r1: 2, c1: 3, r2: 10, c2: 3 }]);
    expect(xml()).toContain("S!$A$2:$A$6");
    expect(xml()).toContain("C2:C10");
    list?.setAreas([]);
    expect(xml()).not.toContain("$A$6");
    if (after === NEWER) expect(xml()).not.toContain("extLst");
    else expect(xml()).toContain('<dataValidations count="1">');
  });

  it("knows which cells are checked and adds a dropdown", async () => {
    const { sheet, xml } = await open(PLAIN);
    expect(isValidated(sheet, 2, 3)).toBe(true);
    expect(isValidated(sheet, 2, 4)).toBe(true);
    expect(isValidated(sheet, 10, 3)).toBe(false);
    addDropdown(sheet, { r1: 2, c1: 5, r2: MAX_ROW, c2: 5 }, "S!$A$2:$A$3");
    expect(isValidated(sheet, 99, 5)).toBe(true);
    expect(xml()).toContain('<dataValidations count="3">');
    expect(xml()).toContain('sqref="E2:E1048576"');
  });

  it("starts a list where the schema wants it", async () => {
    const { sheet, xml } = await open("<pageMargins/>");
    addDropdown(sheet, { r1: 2, c1: 1, r2: 3, c2: 1 }, "S!$A$2:$A$3");
    expect(xml()).toMatch(/<sheetData\/><dataValidations.*<pageMargins\/>/);
  });
});
