import { describe, expect, it } from "vitest";
import {
  buildXlsx,
  miniXlsx,
  packageProblems,
  readParts,
  sheetXml,
  workbookParts,
  type WorkbookSpec,
} from "@@/test/helpers/workbook";
import { openWorkbook, type Workbook } from "./workbook";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PART = "xl/worksheets/sheet1.xml";

const open = (rows: string, extra: Partial<WorkbookSpec> = {}) =>
  openWorkbook(miniXlsx({ sheets: { S: sheetXml(rows) }, ...extra }));

/** Writes the change and returns the sheet's XML, after checking the package. */
async function saved(wb: Workbook): Promise<string> {
  const bytes = await wb.toBytes();
  expect(packageProblems(bytes)).toEqual([]);
  return readParts(bytes)[PART] as string;
}

const change = (wb: Workbook) => {
  const next = wb.copy();
  return { next, sheet: next.sheet("S") };
};

describe("sheet values", () => {
  it("reads every kind of cell", async () => {
    const wb = await open(
      `<row r="1"><c r="A1"><v>1.5</v></c><c r="B1" t="n"><v>2</v></c><c r="C1" t="s"><v>0</v></c><c r="D1" t="inlineStr"><is><r><t>ri</t></r><r><t>ch</t></r><rPh><t>no</t></rPh></is></c><c r="E1" t="str"><f>1</f><v>f_x000D_</v></c><c r="F1" t="b"><v>1</v></c><c r="G1" t="d"><v>2026-01-02</v></c><c r="H1" t="e"><v>#N/A</v></c><c r="I1"><f>A1</f></c><c r="J1" s="0"/></row>`,
      {
        extra: {
          "xl/sharedStrings.xml": `<sst xmlns="${NS}"><si><t xml:space="preserve"> shared </t></si></sst>`,
          "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
        },
      },
    );
    const sheet = wb.sheet("S");
    expect(Array.from({ length: 10 }, (_, col) => sheet.value(1, col))).toEqual(
      [1.5, 2, " shared ", "rich", "f\r", true, 46024, "#N/A", null, null],
    );
    expect(sheet.formulaElement(1, 8)).toBeDefined();
  });

  it("finds rows and cells without r by their position", async () => {
    const wb = await open(
      '<row><c><v>1</v></c><c><v>2</v></c></row><row r="4"><c r="C4"><v>3</v></c><c><v>4</v></c></row><row><c><v>5</v></c></row>',
    );
    const sheet = wb.sheet("S");
    expect(sheet.rowNumbers()).toEqual([1, 4, 5]);
    expect([sheet.value(1, 1), sheet.value(4, 3), sheet.value(5, 0)]).toEqual([
      2, 4, 5,
    ]);
  });

  it("adds 1462 to the dates of a 1904 workbook, and takes it off on writing", async () => {
    const styles = `<styleSheet xmlns="${NS}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
    const wb = await open(
      '<row r="1"><c r="A1" s="1"><v>100</v></c><c r="B1"><v>100</v></c></row>',
      { styles, workbookPr: '<workbookPr date1904="1"/>' },
    );
    expect([wb.sheet("S").value(1, 0), wb.sheet("S").value(1, 1)]).toEqual([
      1562, 100,
    ]);
    const { next, sheet } = change(wb);
    sheet.setCell(1, 0, 1600);
    expect(await saved(next)).toContain('<c r="A1" s="1"><v>138</v></c>');
  });

  it("tells the last row and the width from cells that are not blank", async () => {
    const wb = await open(
      '<row r="1"><c r="A1"><v>1</v></c></row><row r="3"><c r="B3"><f>1</f></c></row><row r="9"><c r="F9" s="0"/><c r="G9" t="inlineStr"><is><t> </t></is></c></row>',
    );
    expect([wb.sheet("S").lastRow(), wb.sheet("S").width()]).toEqual([3, 2]);
  });
});

const TWO =
  '<row r="1"><c r="A1" t="inlineStr"><is><t>h</t></is></c></row><row r="2" ht="30" customHeight="1" spans="1:2"><c r="A2" s="0"><v>2</v></c><c r="B2" cm="1"><v>7</v></c></row><row r="3" hidden="1"  custom = "kept"><c r="A3"><v>3</v></c></row>';

describe("sheet writing", () => {
  it("writes each kind of value, keeping the format, and copies other rows", async () => {
    const { next, sheet } = change(await open(TWO));
    sheet.setCell(2, 2, " <a>\u0001 ");
    sheet.setCell(2, 0, null);
    sheet.setCell(2, 1, true);
    sheet.setCell(5, 0, 8);
    sheet.setCell(6, 0, null);
    const xml = await saved(next);
    expect(xml).toContain(
      '<row r="2" ht="30" customHeight="1"><c r="A2"/><c r="B2" t="b"><v>1</v></c><c r="C2" t="inlineStr"><is><t xml:space="preserve"> &lt;a&gt;_x0001_ </t></is></c></row>',
    );
    expect(xml).toContain(
      '<row r="3" hidden="1"  custom = "kept"><c r="A3"><v>3</v></c></row>',
    );
    expect(xml).toContain(
      '<row r="5"><c r="A5"><v>8</v></c></row></sheetData>',
    );
    const again = await openWorkbook(await next.toBytes());
    expect(again.sheet("S").value(2, 2)).toBe(" <a>\u0001 ");
  });

  it("leaves the workbook it was copied from as it was", async () => {
    const wb = await open(TWO);
    wb.sheet("S");
    const { sheet } = change(wb);
    sheet.setCell(2, 0, 99);
    sheet.insertRow(2);
    expect(wb.sheet("S").value(2, 0)).toBe(2);
    expect(sheet.value(3, 0)).toBe(99);
  });

  it("moves rows with their heights and styles, and keeps the implied positions", async () => {
    const wb = await open(`${TWO}<row><c><v>4</v></c></row>`);
    const { next, sheet } = change(wb);
    sheet.applyRowMap({ last: 3, order: [null, 3, 2] });
    const xml = await saved(next);
    expect(xml).toContain('<row r="3" hidden="1"  custom = "kept"><c r="A3">');
    expect(xml).toContain('<row r="4" ht="30"');
    expect(xml).toContain('<c r="B4" cm="1">');
    expect(xml).toContain('<row r="5"><c r="A5"><v>4</v></c></row>');
    expect(sheet.rowNumbers()).toEqual([1, 3, 4, 5]);
  });

  it("inserts an empty row", async () => {
    const { next, sheet } = change(await open(TWO));
    sheet.insertRow(2);
    expect(await saved(next)).toContain('<row r="4" hidden="1"');
    expect(sheet.value(3, 0)).toBe(2);
    expect(sheet.value(2, 0)).toBeNull();
  });

  it("writes out shared formulas before their first cell is replaced", async () => {
    const { next, sheet } = change(
      await open(
        '<row r="1"><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2+$A$9</f><v>2</v></c></row><row r="2"><c r="B2"><f t="shared" si="0"/></c></row><row r="3"><c r="B3"><f t="shared" si="7"/><v>5</v></c></row>',
      ),
    );
    sheet.setCell(1, 1, "x");
    const xml = await saved(next);
    expect(xml).toContain('<c r="B2"><f>A2*2+$A$9</f></c>');
    expect(xml).toContain('<c r="B3"><v>5</v></c>');
  });

  it("marks a workbook with formulas for recalculation and drops the chain", async () => {
    const parts = workbookParts({
      sheets: { S: sheetXml('<row r="1"><c r="A1"><f>1+1</f></c></row>') },
      types: { "xl/calcChain.xml": "application/x-chain+xml" },
      extra: { "xl/calcChain.xml": "<calcChain/>" },
    });
    parts["xl/_rels/workbook.xml.rels"] = (
      parts["xl/_rels/workbook.xml.rels"] as string
    ).replace(
      "</Relationships>",
      '<Relationship Id="rId9" Type="x/calcChain" Target="calcChain.xml"/></Relationships>',
    );
    const { next, sheet } = change(await openWorkbook(buildXlsx(parts)));
    sheet.setCell(2, 0, 1);
    const bytes = await next.toBytes();
    expect(packageProblems(bytes)).toEqual([]);
    expect(readParts(bytes)["xl/workbook.xml"]).toContain(
      '<calcPr fullCalcOnLoad="1"/>',
    );
    expect(Object.keys(readParts(bytes))).not.toContain("xl/calcChain.xml");
  });

  it("does not mark a workbook without formulas", async () => {
    const { next, sheet } = change(await open(TWO));
    sheet.setCell(2, 0, 1);
    expect(readParts(await next.toBytes())["xl/workbook.xml"]).not.toContain(
      "calcPr",
    );
  });
});

describe("workbook", () => {
  it("adds a tab after the last, and names a filter", async () => {
    const next = (await open(TWO)).copy();
    next.addTab("Statuses").setCell(1, 0, "Label");
    next.setFilterName(next.tabs[0] as never, "'S'!$A$1:$B$3");
    next.setFilterName(next.tabs[0] as never, "'S'!$A$1:$B$4");
    const bytes = await next.toBytes();
    expect(packageProblems(bytes)).toEqual([]);
    const again = await openWorkbook(bytes);
    expect(again.tabs.map((t) => t.name)).toEqual(["S", "Statuses"]);
    expect(again.sheet("Statuses").value(1, 0)).toBe("Label");
    expect(again.definedNames()).toEqual([
      {
        name: "_xlnm._FilterDatabase",
        localSheet: 0,
        value: "'S'!$A$1:$B$4",
      },
    ]);
  });

  it("reads a prefixed workbook without r attributes", async () => {
    const parts = workbookParts({
      sheets: {
        S: `<x:worksheet xmlns:x="${NS}"><x:sheetData><x:row><x:c t="inlineStr"><x:is><x:t>hi</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`,
      },
    });
    const wb = await openWorkbook(buildXlsx(parts));
    const { next, sheet } = change(wb);
    expect(sheet.value(1, 0)).toBe("hi");
    sheet.setCell(1, 1, "there");
    expect(await saved(next)).toContain('<x:c r="B1" t="inlineStr"><x:is>');
  });

  it("refuses a workbook without a worksheet", async () => {
    await expect(openWorkbook(miniXlsx({ sheets: {} }))).rejects.toMatchObject({
      file: { reason: "not-readable" },
    });
  });
});
