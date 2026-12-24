import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { buildPackage } from "@@/test/fakes/excel/workbook";
import { openWorkbook } from "./workbook";
import { attr, elements } from "./xml";

const open = async (data: string, before = "") => {
  const wb = await openWorkbook(
    await buildPackage({ sheets: [{ name: "A", data, before }] }),
  );
  return { wb, sheet: wb.worksheet(must(wb.sheets[0])) };
};

describe("Worksheet", () => {
  it("reads implied positions and writes them out only before a change", async () => {
    const { wb, sheet } = await open(
      "<row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row>",
    );
    expect(sheet.grid().map((r) => r.map((c) => c.value))).toEqual([
      [1, 2],
      [3],
    ]);
    expect(wb.changed()).toBe(false);
    sheet.setValue(4, 1, 9);
    const again = await openWorkbook(await wb.save());
    const xml = again.pkg.text(must(again.sheets[0]).path);
    expect(xml).toContain('<row r="2"><c r="A2"><v>3</v></c></row>');
    expect(xml).toContain('<row r="4"><c r="B4"><v>9</v></c></row>');
  });

  it("puts a new row and cell in order", async () => {
    const { sheet } = await open(
      '<row r="1"><c r="C1"><v>1</v></c></row><row r="5"/>',
    );
    sheet.setValue(3, 0, 1);
    sheet.setValue(1, 0, 2);
    expect([...sheet.rows.keys()].sort()).toEqual([1, 3, 5]);
    expect(sheet.read(1, 0)?.value).toBe(2);
    expect(sheet.read(1, 2)?.value).toBe(1);
    const order = [...sheet.root.children].flatMap((n) =>
      n.type === "element" ? elements(n).map((row) => attr(row, "r")) : [],
    );
    expect(order).toEqual(["1", "3", "5"]);
  });

  it("recomputes the dimension", async () => {
    const { sheet } = await open(
      '<row r="2"><c r="B2"><v>1</v></c></row>',
      '<dimension ref="B2"/>',
    );
    sheet.setValue(5, 3, 1);
    sheet.updateDimension();
    expect(sheet.root.children[0]).toMatchObject({ local: "dimension" });
    expect(JSON.stringify(sheet.root.children[0])).toContain("B2:D5");
  });

  const SHARED =
    '<row r="1"><c r="A1"><f t="shared" ref="A1:A2" si="0">B1*$C$1</f><v>1</v></c></row>' +
    '<row r="2"><c r="A2"><f t="shared" si="0"/><v>2</v></c></row>';

  it("expands a shared formula into each cell", async () => {
    const { wb, sheet } = await open(SHARED);
    sheet.expandShared(() => true);
    const again = await openWorkbook(await wb.save());
    const xml = again.pkg.text(sheet.path);
    expect(xml).toContain("<f>B1*$C$1</f>");
    expect(xml).toContain("<f>B2*$C$1</f>");
    expect(xml).not.toContain("shared");
  });

  it("keeps the other cells' formula when the defining cell is overwritten", async () => {
    const { wb, sheet } = await open(SHARED);
    sheet.setValue(1, 0, "typed");
    const again = await openWorkbook(await wb.save());
    expect(again.pkg.text(sheet.path)).toContain("<f>B2*$C$1</f>");
  });
});
