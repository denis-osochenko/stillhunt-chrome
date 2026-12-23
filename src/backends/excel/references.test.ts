import { describe, expect, it } from "vitest";
import {
  partText,
  row,
  s,
  xlsx,
  type SheetParts,
  type XlsxParts,
} from "@@/test/helpers/xlsx-parts";
import { FileError } from "./file";
import { checkKeepable, lastJobRow, moveRows } from "./references";
import { Workbook } from "./workbook";

const HEADER = row(1, s("A1", "Company"), s("B1", "Title"), s("C1", "Note"));
const job = (r: number, name: string, extra = "") =>
  row(r, s(`A${r}`, name), s(`B${r}`, "Engineer"), extra);
/** Jobs in rows 2 to 4. */
const DATA = `<sheetData>${HEADER}${job(2, "Acme")}${job(3, "Globex")}${job(4, "Initech")}</sheetData>`;

/** Row 4 moves to row 2, and rows 2 and 3 move down one. */
const PERMUTE = {
  kind: "permute" as const,
  to: new Map([
    [4, 2],
    [2, 3],
    [3, 4],
  ]),
  last: 4,
};
const INSERT = { kind: "insert" as const, last: 4 };

const main = (after = "", data = DATA): SheetParts => ({
  name: "Tracker",
  body: `${data}${after}`,
});

const open = async (parts: XlsxParts) => Workbook.open(await xlsx(parts));

const moved = async (
  parts: XlsxParts,
  move: typeof PERMUTE | typeof INSERT = PERMUTE,
) => {
  const book = await open(parts);
  await moveRows(book, move);
  const bytes = await book.save();
  return async (name = "xl/worksheets/sheet1.xml") =>
    (await partText(bytes, name)) ?? "";
};

const refusal = async (parts: XlsxParts): Promise<string> => {
  const error = await open(parts)
    .then(checkKeepable)
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  expect(error).toBeInstanceOf(FileError);
  expect((error as FileError).kind).toBe("unsupported");
  return (error as FileError).what;
};

describe("references to jobs follow them when rows move", () => {
  it("formulas in cells of the main tab and of others", async () => {
    const data = `<sheetData>${HEADER}${job(2, "Acme", '<c r="C2"><f>A2&amp;B2</f><v>x</v></c>')}${job(3, "Globex")}${job(4, "Initech")}</sheetData>`;
    const part = await moved({
      sheets: [
        main("", data),
        {
          name: "Notes",
          body: '<sheetData><row r="1"><c r="A1"><f>Tracker!A4</f></c><c r="B1"><f>COUNTA(Tracker!A2:A4)</f></c><c r="C1"><f>SUM(Tracker!A:A)</f></c></row></sheetData>',
        },
      ],
    });
    expect(await part()).toContain('<c r="C3"><f>A3&amp;B3</f>');
    const other = await part("xl/worksheets/sheet2.xml");
    expect(other).toContain("<f>Tracker!A2</f>");
    expect(other).toContain("<f>COUNTA(Tracker!A2:A4)</f>");
    expect(other).toContain("<f>SUM(Tracker!A:A)</f>");
  });

  it("shared formulas on the main tab are written out cell by cell", async () => {
    const data = `<sheetData>${HEADER}${job(2, "Acme", '<c r="C2"><f t="shared" ref="C2:C4" si="0">LEN(A2)</f></c>')}${job(3, "Globex", '<c r="C3"><f t="shared" si="0"/></c>')}${job(4, "Initech", '<c r="C4"><f t="shared" si="0"/></c>')}</sheetData>`;
    const sheet = await (await moved({ sheets: [main("", data)] }))();
    expect(sheet).not.toContain("shared");
    for (const r of [2, 3, 4])
      expect(sheet).toContain(`<c r="C${r}"><f>LEN(A${r})</f></c>`);
  });

  it("comments, note boxes and single-row pictures", async () => {
    const part = await moved({
      sheets: [
        {
          ...main('<legacyDrawing r:id="rId2"/>'),
          rels: [
            { type: "comments", target: "xl/comments1.xml" },
            { type: "vmlDrawing", target: "xl/drawings/vmlDrawing1.vml" },
            { type: "drawing", target: "xl/drawings/drawing1.xml" },
          ],
        },
      ],
      parts: {
        "xl/comments1.xml":
          '<comments><commentList><comment ref="C4" authorId="0"><text><t>call</t></text></comment></commentList></comments>',
        "xl/drawings/vmlDrawing1.vml":
          '<xml xmlns:x="urn:schemas-microsoft-com:office:excel"><x:ClientData ObjectType="Note"><x:Anchor>3, 15, 3, 2, 5, 31, 4, 1</x:Anchor><x:Row>3</x:Row><x:Column>2</x:Column></x:ClientData></xml>',
        "xl/drawings/drawing1.xml":
          "<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:row>3</xdr:row></xdr:from><xdr:to><xdr:col>4</xdr:col><xdr:row>3</xdr:row></xdr:to><xdr:pic/></xdr:twoCellAnchor></xdr:wsDr>",
      },
    });
    expect(await part("xl/comments1.xml")).toContain('<comment ref="C2"');
    const vml = await part("xl/drawings/vmlDrawing1.vml");
    expect(vml).toContain("<x:Row>1</x:Row>");
    expect(vml).toContain("<x:Anchor>3, 15, 1, 2, 5, 31, 2, 1</x:Anchor>");
    expect(await part("xl/drawings/drawing1.xml")).toContain(
      "<xdr:row>1</xdr:row></xdr:from>",
    );
  });

  it("merges, the filter, links, rules and dropdowns", async () => {
    const after =
      '<autoFilter ref="A1:C4"/><mergeCells count="1"><mergeCell ref="B4:C4"/></mergeCells>' +
      '<conditionalFormatting sqref="A4:C4"><cfRule type="expression" priority="1"><formula>$A4="x"</formula></cfRule></conditionalFormatting>' +
      '<dataValidations count="1"><dataValidation type="list" sqref="C2 C4"><formula1>"a,b"</formula1></dataValidation></dataValidations>' +
      '<hyperlinks><hyperlink ref="A4" location="Tracker!B4"/></hyperlinks>';
    const sheet = await (await moved({ sheets: [main(after)] }))();
    expect(sheet).toContain('<autoFilter ref="A1:C4"');
    expect(sheet).toContain('<mergeCell ref="B2:C2"');
    expect(sheet).toContain('<conditionalFormatting sqref="A2:C2">');
    expect(sheet).toContain('<formula>$A2="x"</formula>');
    expect(sheet).toContain('sqref="C3 C2"');
    expect(sheet).toContain('<hyperlink ref="A2" location="Tracker!B2"');
  });

  it("an inserted row grows ranges over every job", async () => {
    const after = '<autoFilter ref="A1:C4"/>';
    const part = await moved(
      {
        sheets: [main(after)],
        definedNames:
          '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$C$4</definedName><definedName name="Companies">Tracker!$A$2:$A$4</definedName>',
      },
      INSERT,
    );
    expect(await part()).toContain('<autoFilter ref="A1:C5"');
    const book = await part("xl/workbook.xml");
    expect(book).toContain("Tracker!$A$1:$C$5</definedName>");
    expect(book).toContain("Tracker!$A$2:$A$5</definedName>");
  });

  it("charts, tables and pivot sources", async () => {
    const part = await moved(
      {
        sheets: [
          {
            ...main(),
            rels: [{ type: "table", target: "xl/tables/table1.xml" }],
          },
        ],
        parts: {
          "xl/tables/table1.xml":
            '<table id="1" name="Jobs" ref="A1:C4"><autoFilter ref="A1:C4"/><tableColumns/></table>',
          "xl/charts/chart1.xml":
            "<c:chartSpace><c:f>Tracker!$B$2:$B$4</c:f></c:chartSpace>",
          "xl/pivotCache/pivotCacheDefinition1.xml":
            '<pivotCacheDefinition><cacheSource><worksheetSource ref="A1:C4" sheet="Tracker"/></cacheSource></pivotCacheDefinition>',
        },
      },
      INSERT,
    );
    expect(await part("xl/tables/table1.xml")).toContain('ref="A1:C5"');
    expect(await part("xl/charts/chart1.xml")).toContain(
      "<c:f>Tracker!$B$2:$B$5</c:f>",
    );
    expect(await part("xl/pivotCache/pivotCacheDefinition1.xml")).toContain(
      'ref="A1:C5"',
    );
  });

  it("parts it does not move are kept byte for byte", async () => {
    const custom = "<anything><kept  spaced='yes'/></anything>";
    const part = await moved({
      sheets: [main()],
      parts: { "customXml/item1.xml": custom },
    });
    expect(await part("customXml/item1.xml")).toBe(custom);
  });
});

describe("references that cannot be kept right refuse the file", () => {
  const other = (formula: string): SheetParts => ({
    name: "Notes",
    body: `<sheetData><row r="1"><c r="A1"><f>${formula}</f></c></row></sheetData>`,
  });

  it.each<[string, XlsxParts, string]>([
    [
      "a formula over part of the jobs",
      { sheets: [main(), other("SUM(Tracker!A2:A3)")] },
      "a formula that points to a block of rows",
    ],
    [
      "a formula across several tabs",
      {
        sheets: [
          main(),
          { name: "B", body: "<sheetData/>" },
          other("SUM(Tracker:B!A2)"),
        ],
      },
      "a formula across several tabs",
    ],
    [
      "a chart over part of the jobs",
      {
        sheets: [main()],
        parts: {
          "xl/charts/chart1.xml": "<c><f>Tracker!$A$3:$A$4</f></c>",
        },
      },
      "a chart that points to a block of rows",
    ],
    [
      "a named range over part of the jobs",
      {
        sheets: [main()],
        definedNames: '<definedName name="x">Tracker!$A$2:$A$3</definedName>',
      },
      "a named range that points to a block of rows",
    ],
    [
      "cells merged over several jobs",
      {
        sheets: [main('<mergeCells><mergeCell ref="A2:A3"/></mergeCells>')],
      },
      "merged cells that span several rows",
    ],
    [
      "a pivot table on the main tab",
      {
        sheets: [
          {
            ...main(),
            rels: [{ type: "pivotTable", target: "xl/pivotTables/p1.xml" }],
          },
        ],
        parts: { "xl/pivotTables/p1.xml": "<pivotTableDefinition/>" },
      },
      "a pivot table",
    ],
    [
      "macros",
      { sheets: [main()], parts: { "xl/vbaProject.bin": "x" } },
      "macros",
    ],
    [
      "a signature",
      { sheets: [main()], parts: { "_xmlsignatures/sig1.xml": "<x/>" } },
      "a digital signature",
    ],
    [
      "a table with a totals row",
      {
        sheets: [
          {
            ...main(),
            rels: [{ type: "table", target: "xl/tables/table1.xml" }],
          },
        ],
        parts: {
          "xl/tables/table1.xml": '<table ref="A1:C5" totalsRowCount="1"/>',
        },
      },
      "a table with a totals row",
    ],
    [
      "a table that stops short of the jobs",
      {
        sheets: [
          {
            ...main(),
            rels: [{ type: "table", target: "xl/tables/table1.xml" }],
          },
        ],
        parts: { "xl/tables/table1.xml": '<table ref="A1:C3"/>' },
      },
      "a table that doesn't take in every job",
    ],
    [
      "form controls",
      { sheets: [main("<controls/>")] },
      "form controls or embedded objects",
    ],
  ])("%s", async (_, parts, what) => {
    expect(await refusal(parts)).toBe(what);
  });

  it("checking changes nothing", async () => {
    const bytes = await xlsx({
      sheets: [main(), other("Tracker!A2")],
      styles: "<styleSheet/>",
    });
    const book = await Workbook.open(bytes);
    await checkKeepable(book);
    expect(await book.pkg.save()).toEqual(bytes);
  });
});

describe("lastJobRow", () => {
  it("is the last row with a company or a title", async () => {
    const data = `<sheetData>${HEADER}${job(2, "Acme")}${row(7, s("C7", "stray note"))}</sheetData>`;
    expect(lastJobRow(await open({ sheets: [main("", data)] }))).toBe(2);
  });
});

describe("references Excel writes in less common ways", () => {
  it("overwriting the master of a shared formula leaves the others whole", async () => {
    const data = `<sheetData>${HEADER}${job(2, "Acme", '<c r="C2"><f t="shared" ref="C2:C3" si="0">A2&amp;"x"</f><v>x</v></c>')}${job(3, "Globex", '<c r="C3"><f t="shared" si="0"/><v>y</v></c>')}</sheetData>`;
    const book = await open({ sheets: [main("", data)] });
    book.sheet(book.main).write(2, 2, "typed");
    const text = await partText(await book.save(), "xl/worksheets/sheet1.xml");
    expect(text).toContain('<c r="C3"><f>A3&amp;"x"</f>');
    expect(text).not.toContain("shared");
  });

  it("a rule offset that leaves the top of the sheet wraps, as in Excel", async () => {
    const part = await moved({
      sheets: [
        main(
          '<conditionalFormatting sqref="B4"><cfRule type="expression" priority="1"><formula>B4=B1</formula></cfRule></conditionalFormatting>',
        ),
      ],
    });
    expect(await part()).toContain("<formula>B2=B1048575</formula>");
  });

  it("follows a job from another tab when the main tab has an apostrophe", async () => {
    const part = await moved(
      {
        sheets: [
          { ...main(), name: "Dan's jobs" },
          {
            name: "Notes",
            body: `<sheetData><row r="1"><c r="A1"><f>'Dan''s jobs'!A2</f></c></row></sheetData>`,
          },
        ],
        definedNames: `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'Dan''s jobs'!$A$1:$C$4</definedName>`,
      },
      INSERT,
    );
    expect(await part("xl/worksheets/sheet2.xml")).toContain(
      "<f>'Dan''s jobs'!A3</f>",
    );
    expect(await part("xl/workbook.xml")).toContain("$A$1:$C$5<");
  });

  it("refuses a formula across tabs that include the main one without naming it", async () => {
    expect(
      await refusal({
        sheets: [
          { name: "Jan", body: "<sheetData/>" },
          main(),
          {
            name: "Mar",
            body: '<sheetData><row r="1"><c r="A1"><f>SUM(Jan:Mar!B2)</f></c></row></sheetData>',
          },
        ],
      }),
    ).toContain("several tabs");
  });

  it("moves a cell named by a data bar's threshold", async () => {
    const part = await moved({
      sheets: [
        main(
          '<conditionalFormatting sqref="C2:C4"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="num" val="$C$4"/><cfvo type="max"/><color rgb="FF000000"/></dataBar></cfRule></conditionalFormatting>',
        ),
      ],
    });
    expect(await part()).toContain('<cfvo type="num" val="$C$2"/>');
  });

  it("an insert drops empty rows at the very end of the sheet", async () => {
    const data = DATA.replace(
      "</sheetData>",
      '<row r="1048575"><c r="A1048575" s="0"/></row><row r="1048576"><c r="A1048576" s="0"/></row></sheetData>',
    );
    const part = await moved({ sheets: [main("", data)] }, INSERT);
    const text = await part();
    expect(text.match(/r="1048576"/g)).toHaveLength(1);
    expect(text).toContain('<c r="A5" ');
  });

  it("an insert refuses content in the last row rather than lose it", async () => {
    const data = DATA.replace(
      "</sheetData>",
      `${row(1048576, s("A1048576", "end"))}</sheetData>`,
    );
    const book = await open({ sheets: [main("", data)] });
    await expect(moveRows(book, INSERT)).rejects.toMatchObject({
      kind: "unsupported",
    });
  });
});

describe("the fragment of a web link is part of the address, not a cell", () => {
  const RELS = "xl/worksheets/_rels/sheet1.xml.rels";
  const linked = (location: string): XlsxParts => ({
    sheets: [
      main(
        `<hyperlinks><hyperlink ref="A4" r:id="rId1" location="${location}"/></hyperlinks>`,
      ),
    ],
    parts: {
      [RELS]:
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://careers.example.com/" TargetMode="External"/></Relationships>',
    },
  });

  it.each(["/jobs/JR1234", "/jobs/R3", "A2"])(
    "%s stays as written when its row moves",
    async (location) => {
      for (const move of [PERMUTE, INSERT]) {
        const part = await moved(linked(location), move);
        expect(await part()).toContain(`location="${location}"`);
      }
    },
  );

  it("does not refuse a file whose address looks like a block of rows", async () => {
    const book = await open(linked("t=A2:A3"));
    await expect(checkKeepable(book)).resolves.toBeUndefined();
  });

  it("still moves a link within the file", async () => {
    const part = await moved({
      sheets: [
        main(
          '<hyperlinks><hyperlink ref="B2" location="Tracker!A4"/></hyperlinks>',
        ),
      ],
    });
    expect(await part()).toContain('ref="B3" location="Tracker!A2"');
  });
});
