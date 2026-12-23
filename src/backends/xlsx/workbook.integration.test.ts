import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import * as ops from "@/backends/ops/table-ops";
import {
  STYLES_XML,
  sheetDataXml,
  worksheetXml,
  xlsxBytes,
  type SheetSpec,
  type Value,
} from "@@/test/helpers/xlsx";
import { MemoryBackend } from "@/backends/memory";
import { readWorkbook, writeWorkbook } from "./workbook";
import { readZip, writeZip } from "./zip";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT_COMMENTS =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml";

const text = (bytes: Uint8Array, path: string): string =>
  new TextDecoder().decode(readZip(bytes).get(path));

/** Three jobs out of order: Acme (Closed) on row 2, Globex (Offer) on row 3 with a formula, Initech (Saved) on row 4. */
const JOBS: Value[][] = [
  ["Company", "Title", "Status", "Added on", "Updated on", "Notes"],
  ["Acme", "Eng", "Rejected", 46082, 46083, "first"],
  ["Globex", "Ops", "Offer", 46082, 46084, null],
  ["Initech", "QA", "Saved", 46082, 46085, "third"],
];

/** Main tab with a formula, a user rule, a hyperlink and a comment on row 3. */
function trackerXml(): string {
  const data = sheetDataXml(JOBS).replace(
    '<c r="F3" t="inlineStr"><is><t></t></is></c>',
    "",
  );
  const withFormula = data
    .replace("</row></sheetData>", "</row></sheetData>")
    .replace(
      '<row r="3"><c r="A3" t="inlineStr"><is><t>Globex</t></is></c>',
      '<row r="3"><c r="A3" t="inlineStr"><is><t>Globex</t></is></c>',
    );
  const sheetData = withFormula.replace(
    /<row r="3">([\s\S]*?)<\/row>/,
    (_m, cells: string) =>
      `<row r="3">${cells}<c r="G3"><f>C3&amp;"!"</f><v>Offer!</v></c></row>`,
  );
  return worksheetXml(
    sheetData,
    '<autoFilter ref="A1:F4"/>' +
      '<conditionalFormatting sqref="F2:F10"><cfRule type="cellIs" dxfId="0" priority="7" operator="equal"><formula>"x"</formula></cfRule></conditionalFormatting>' +
      '<hyperlinks><hyperlink ref="A3" location="Journal!A1" display="journal"/></hyperlinks>' +
      '<legacyDrawing r:id="rIdV"/>',
  );
}

const COMMENTS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="${NS}"><authors><author>me</author></authors><commentList><comment ref="B3" authorId="0"><text><r><t>check</t></r></text></comment></commentList></comments>`;
const VML = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 1, 10, 4, 15, 4, 4</x:Anchor><x:Row>2</x:Row><x:Column>1</x:Column></x:ClientData></v:shape></xml>`;
const TRACKER_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdC" Type="${REL}/comments" Target="../comments1.xml"/><Relationship Id="rIdV" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/></Relationships>`;
const CUSTOM = '<custom xmlns="urn:example">kept as it is</custom>';

/** Tracker, Journal (refers to Tracker!C3), and a custom part that nothing refers to. */
function sampleFile(journalFormula = "Tracker!C3"): Uint8Array {
  const journal: SheetSpec = {
    name: "Journal",
    xml: worksheetXml(
      `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Status</t></is></c><c r="B1"><f>${journalFormula}</f><v>Offer</v></c></row></sheetData>`,
    ),
  };
  return xlsxBytes(
    [{ name: "Tracker", xml: trackerXml() }, journal],
    {
      "xl/comments1.xml": COMMENTS,
      "xl/drawings/vmlDrawing1.vml": VML,
      "xl/worksheets/_rels/sheet1.xml.rels": TRACKER_RELS,
      "customXml/item1.xml": CUSTOM,
    },
    {
      contentTypesExtra: `<Override PartName="/xl/comments1.xml" ContentType="${CT_COMMENTS}"/>`,
    },
  );
}

describe("tidy on read (excel PRD §5, M7)", () => {
  it("sorts the jobs, moves their formulas, comments and links with them, and adds the missing tabs", () => {
    const wb = readWorkbook(sampleFile());
    expect(wb.doc.formulas).toEqual(new Set(["2:6"]));
    expect(
      wb.doc.rules.some((r) => !r.ours && String(r.spec).includes('"x"')),
    ).toBe(true);
    const seeded = ops.ensureFormatting(ops.ensureSchema(wb.doc));
    const sorted = ops.sortDocument(seeded).doc;
    const out = writeWorkbook(wb, sorted);
    expect(out).not.toBeNull();
    const bytes = out as Uint8Array;
    const main = text(bytes, "xl/worksheets/sheet1.xml");
    // Globex (Offer) moved to row 2 with its formula and its hyperlink.
    expect(main).toContain('<c r="G2"><f>C2&amp;"!"</f><v>Offer!</v></c>');
    expect(main).toContain(
      '<hyperlink ref="A2" location="Journal!A1" display="journal"/>',
    );
    expect(text(bytes, "xl/comments1.xml")).toContain('<comment ref="B2"');
    expect(text(bytes, "xl/drawings/vmlDrawing1.vml")).toContain(
      "<x:Row>1</x:Row>",
    );
    // The user's conditional format is kept exactly.
    expect(main).toContain(
      '<conditionalFormatting sqref="F2:F10"><cfRule type="cellIs" dxfId="0" priority="7" operator="equal"><formula>"x"</formula></cfRule></conditionalFormatting>',
    );
    // Another tab's reference follows the job.
    expect(text(bytes, "xl/worksheets/sheet2.xml")).toContain(
      "<f>Tracker!C2</f>",
    );
    // Missing tabs are added, with the tracker's rules.
    const again = readWorkbook(bytes);
    expect(again.doc.tables.categories.length).toBeGreaterThan(1);
    expect(again.doc.tables.settings).toContainEqual([
      "Formatting version",
      expect.any(String),
    ]);
    expect(again.doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Initech",
      "Acme",
    ]);
    // Parts nothing touched are the same bytes.
    expect(readZip(bytes).get("customXml/item1.xml")).toEqual(
      readZip(sampleFile()).get("customXml/item1.xml"),
    );
  });

  it("leaves a file alone when nothing is out of place, and writes it once more when a tidy changes it", () => {
    const wb = readWorkbook(sampleFile());
    const tidy = ops.sortDocument(
      ops.ensureFormatting(ops.ensureSchema(wb.doc)),
    ).doc;
    const once = writeWorkbook(wb, tidy) as Uint8Array;
    const twice = readWorkbook(once);
    const quiet = ops.sortDocument(
      ops.ensureFormatting(ops.ensureSchema(twice.doc)),
    ).doc;
    expect(writeWorkbook(twice, quiet)).toBeNull();
  });

  it("does not write a file that is already tidy", () => {
    // The sample has no colour rules yet, so its first write changes it; the written file is tidy.
    const wb = readWorkbook(sampleFile());
    const written = writeWorkbook(wb, wb.doc) as Uint8Array;
    expect(written).not.toBeNull();
    const again = readWorkbook(written);
    expect(writeWorkbook(again, again.doc)).toBeNull();
  });

  it("does not write a tidy file whose only difference is the calc flag that is missing", () => {
    const wb = readWorkbook(sampleFile());
    const tidy = writeWorkbook(
      wb,
      ops.sortDocument(ops.ensureFormatting(ops.ensureSchema(wb.doc))).doc,
    ) as Uint8Array;
    const parts = readZip(tidy);
    const workbook = text(tidy, "xl/workbook.xml");
    expect(workbook).toContain(' fullCalcOnLoad="1"');
    parts.set(
      "xl/workbook.xml",
      new TextEncoder().encode(workbook.replace(' fullCalcOnLoad="1"', "")),
    );
    const unflagged = readWorkbook(writeZip(parts));
    expect(writeWorkbook(unflagged, unflagged.doc)).toBeNull();
  });
});

describe("typed cells show their text (excel PRD §9, board HLD §8.3)", () => {
  it("shows a date-formatted serial in a user column as its date in the loaded row", async () => {
    // An Interview column (G): a serial in a yyyy-mm-dd style (cellXfs 1) on Acme's row.
    const rows = JOBS.map((row, r) => [
      ...row,
      r === 0 ? "Interview" : r === 1 ? 46100 : null,
    ]);
    const bytes = xlsxBytes([
      {
        name: "Tracker",
        xml: worksheetXml(
          sheetDataXml(rows, (r, c) => (r === 1 && c === 6 ? 1 : undefined)),
        ),
      },
    ]);
    const loaded = await new MemoryBackend(readWorkbook(bytes).doc).load();
    const acme = loaded.rows.find((r) => r.company === "Acme");
    expect(acme?.extra.Interview).toBe("2026-03-19");
    expect(acme?.typed).toEqual(["Interview"]);
  });
});

describe("text a worksheet can hold (excel PRD §5)", () => {
  it("refuses a note with a control character and leaves the file as it was", () => {
    const bytes = sampleFile();
    const copy = bytes.slice();
    const wb = readWorkbook(bytes);
    const doc = structuredClone(wb.doc);
    const row = doc.tables.main[1] as string[];
    row[5] = "first\u000Bnote";
    let caught: unknown;
    try {
      writeWorkbook(wb, doc);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect((caught as TrackerError).code).toBe("SchemaInvalid");
    expect(bytes).toEqual(copy);
  });
});

describe("category colours of a file (excel PRD §4.4)", () => {
  it("reads a category colour that is a theme colour with a tint as its hex", () => {
    const themed = STYLES_XML.replace('<fills count="3">', '<fills count="4">')
      .replace(
        "</fills>",
        '<fill><patternFill patternType="solid"><fgColor theme="9" tint="0.6"/><bgColor indexed="64"/></patternFill></fill></fills>',
      )
      .replace('<cellXfs count="4">', '<cellXfs count="5">')
      .replace(
        "</cellXfs>",
        '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/></cellXfs>',
      );
    const categories =
      '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Offer</t></is></c><c r="B2" s="4"/></row></sheetData>';
    const bytes = xlsxBytes(
      [
        { name: "Tracker", rows: JOBS as Value[][] },
        { name: "Categories", xml: worksheetXml(categories) },
      ],
      { "xl/styles.xml": themed },
    );
    expect(readWorkbook(bytes).doc.tables.categories[1]).toEqual([
      "Offer",
      "#C5E0B4",
    ]);
  });
});

describe("the user's own rules when a job is added (excel PRD M8)", () => {
  it("adds a job past relative formula rules over A2:F100 and keeps both rules", () => {
    const rules =
      '<conditionalFormatting sqref="A2:F100"><cfRule type="expression" dxfId="0" priority="1"><formula>$F2="urgent"</formula></cfRule></conditionalFormatting>' +
      '<conditionalFormatting sqref="A2:F100"><cfRule type="expression" dxfId="0" priority="2"><formula>NOT(ISERROR(SEARCH("x",F2)))</formula></cfRule></conditionalFormatting>';
    const bytes = xlsxBytes([
      {
        name: "Tracker",
        xml: worksheetXml(sheetDataXml(JOBS), rules),
      },
    ]);
    const wb = readWorkbook(bytes);
    const added = ops.insertRow(
      wb.doc,
      { company: "Hooli", title: "PM" },
      "2026-12-23",
    ).doc;
    const out = writeWorkbook(wb, added) as Uint8Array;
    const main = text(out, "xl/worksheets/sheet1.xml");
    expect(main).toContain('<formula>$F2="urgent"</formula>');
    expect(main).toContain('<formula>NOT(ISERROR(SEARCH("x",F2)))</formula>');
    // The rules cover the whole table, so their range grows over the job added; their formulas keep their rows.
    expect(main).toContain('<conditionalFormatting sqref="A2:F101">');
  });
});

describe("refusals (excel PRD §4.4, M5, M8)", () => {
  const refuse = (bytes: Uint8Array, code: string, message?: string): void => {
    let caught: unknown;
    try {
      readWorkbook(bytes);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect((caught as TrackerError).code).toBe(code);
    if (message !== undefined)
      expect((caught as TrackerError).message).toBe(message);
  };

  it("names a chart, a macro, a pivot table, a link to another file and a named range", () => {
    const base = [{ name: "Tracker", rows: JOBS as Value[][] }];
    refuse(
      xlsxBytes(base, { "xl/charts/chart1.xml": "<c/>" }),
      "FileUnsupported",
      "a chart",
    );
    refuse(
      xlsxBytes(base, { "xl/vbaProject.bin": new Uint8Array([1]) }),
      "FileUnsupported",
      "a macro",
    );
    refuse(
      xlsxBytes(base, { "xl/pivotTables/pivotTable1.xml": "<p/>" }),
      "FileUnsupported",
      "a pivot table",
    );
    refuse(
      xlsxBytes(base, { "xl/externalLinks/externalLink1.xml": "<e/>" }),
      "FileUnsupported",
      "a link to another file",
    );
    refuse(
      xlsxBytes(
        base,
        {},
        {
          workbookExtra:
            '<definedNames><definedName name="Pipeline">Tracker!$A$2:$A$9</definedName></definedNames>',
        },
      ),
      "FileUnsupported",
      "a named range",
    );
  });

  it("refuses a sheet written with namespace prefixes, rather than writing its cells twice", () => {
    // The codec writes unprefixed elements, so a prefixed sheet is refused: its cells would be duplicated.
    const prefixed = (inner: string): string =>
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<x:worksheet xmlns:x="${NS}">${inner}</x:worksheet>`;
    const data = sheetDataXml(JOBS).replace(
      /<(\/?)(sheetData|row|c|is|t)\b/g,
      "<$1x:$2",
    );
    refuse(
      xlsxBytes([{ name: "Tracker", xml: prefixed(data) }]),
      "FileUnsupported",
      "a sheet with XML namespace prefixes",
    );
    refuse(
      xlsxBytes([
        {
          name: "Tracker",
          xml: worksheetXml(data.replace(/<(\/?)row\b/g, "<$1x:row")),
        },
      ]),
      "FileUnsupported",
      "a sheet with XML namespace prefixes",
    );
  });

  it("refuses a table on the tracker tab, and keeps one on another tab", () => {
    const table = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="${NS}" id="1" name="Jobs" displayName="Jobs" ref="A1:B2"><autoFilter ref="A1:B2"/><tableColumns count="2"><tableColumn id="1" name="Company"/><tableColumn id="2" name="Title"/></tableColumns></table>`;
    const rels = (target: string): string =>
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdT" Type="${REL}/table" Target="${target}"/></Relationships>`;
    const base = [
      { name: "Tracker", rows: JOBS as Value[][] },
      { name: "Other", rows: [["x"]] },
    ];
    refuse(
      xlsxBytes(base, {
        "xl/tables/table1.xml": table,
        "xl/worksheets/_rels/sheet1.xml.rels": rels("../tables/table1.xml"),
      }),
      "FileUnsupported",
      "a table",
    );
    expect(
      readWorkbook(
        xlsxBytes(base, {
          "xl/tables/table1.xml": table,
          "xl/worksheets/_rels/sheet2.xml.rels": rels("../tables/table1.xml"),
        }),
      ).doc.tables.main,
    ).toHaveLength(4);
  });

  it("refuses a print area or print titles of the tracker tab, and keeps one of another tab", () => {
    const base = [
      { name: "Tracker", rows: JOBS as Value[][] },
      { name: "Other", rows: [["x"]] },
    ];
    const names = (inner: string): string =>
      `<definedNames>${inner}</definedNames>`;
    refuse(
      xlsxBytes(
        base,
        {},
        {
          workbookExtra: names(
            '<definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$1:$F$4</definedName>',
          ),
        },
      ),
      "FileUnsupported",
      "a print area",
    );
    refuse(
      xlsxBytes(
        base,
        {},
        {
          workbookExtra: names(
            '<definedName name="_xlnm.Print_Titles" localSheetId="0">Tracker!$1:$1</definedName>',
          ),
        },
      ),
      "FileUnsupported",
      "print titles",
    );
    expect(
      readWorkbook(
        xlsxBytes(
          base,
          {},
          {
            workbookExtra: names(
              '<definedName name="_xlnm.Print_Area" localSheetId="1">Other!$A$1:$A$1</definedName>',
            ),
          },
        ),
      ).doc.tables.main,
    ).toHaveLength(4);
  });

  it("keeps defined names that do not refer to the tracker tab, and the filter name Excel writes", () => {
    const base = [
      { name: "Tracker", rows: JOBS as Value[][] },
      { name: "Other", rows: [["x"]] },
    ];
    const bytes = xlsxBytes(
      base,
      {},
      {
        workbookExtra:
          '<definedNames><definedName name="Rates">Other!$A$1</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$F$4</definedName></definedNames>',
      },
    );
    expect(readWorkbook(bytes).doc.tables.main).toHaveLength(4);
  });

  it("refuses a move that would split a range the other tab refers to, and leaves the file as it was", () => {
    // Journal sums F2:F3: after the tidy sort (Offer, Saved, Closed) those rows are not one block of jobs.
    const bytes = sampleFile("SUM(Tracker!F2:F3)");
    const copy = bytes.slice();
    const wb = readWorkbook(bytes);
    const sorted = ops.sortDocument(
      ops.ensureFormatting(ops.ensureSchema(wb.doc)),
    ).doc;
    let caught: unknown;
    try {
      writeWorkbook(wb, sorted);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect((caught as TrackerError).code).toBe("FileUnsupported");
    expect((caught as TrackerError).message).toBe(
      "a range that refers to rows that move",
    );
    expect(bytes).toEqual(copy);
  });
});

describe("the calculation chain (excel PRD §5)", () => {
  const CT_CALC_CHAIN =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml";
  /** Jobs already in order, with a formula on the first one's row. */
  const SORTED: Value[][] = [
    ["Company", "Title", "Status", "Added on", "Updated on", "Notes"],
    ["Globex", "Ops", "Offer", 46082, 46084, null],
    ["Initech", "QA", "Saved", 46082, 46085, "third"],
    ["Acme", "Eng", "Rejected", 46082, 46083, "first"],
  ];

  function sortedSample(): Uint8Array {
    const data = sheetDataXml(SORTED).replace(
      '</row><row r="3">',
      '<c r="G2"><f>C2&amp;"!"</f><v>Offer!</v></c></row><row r="3">',
    );
    return xlsxBytes([{ name: "Tracker", xml: worksheetXml(data) }]);
  }

  /** A copy of `bytes` with a calculation chain listing its formula cell, as Excel writes one. */
  function withCalcChain(bytes: Uint8Array): Uint8Array {
    const parts = readZip(bytes);
    const put = (path: string, s: string): void => {
      parts.set(path, new TextEncoder().encode(s));
    };
    put(
      "xl/calcChain.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<calcChain xmlns="${NS}"><c r="G2" i="1"/></calcChain>`,
    );
    put(
      "[Content_Types].xml",
      text(bytes, "[Content_Types].xml").replace(
        "</Types>",
        `<Override PartName="/xl/calcChain.xml" ContentType="${CT_CALC_CHAIN}"/></Types>`,
      ),
    );
    put(
      "xl/_rels/workbook.xml.rels",
      text(bytes, "xl/_rels/workbook.xml.rels").replace(
        "</Relationships>",
        `<Relationship Id="rIdCC" Type="${REL}/calcChain" Target="calcChain.xml"/></Relationships>`,
      ),
    );
    return writeZip(parts);
  }

  it("drops the chain, its relationship and its content type when a formula moves", () => {
    const wb = readWorkbook(withCalcChain(sampleFile()));
    const sorted = ops.sortDocument(
      ops.ensureFormatting(ops.ensureSchema(wb.doc)),
    ).doc;
    const out = writeWorkbook(wb, sorted) as Uint8Array;
    expect(readZip(out).has("xl/calcChain.xml")).toBe(false);
    expect(text(out, "xl/_rels/workbook.xml.rels")).not.toContain("calcChain");
    expect(text(out, "[Content_Types].xml")).not.toContain("calcChain");
  });

  it("keeps the chain byte for byte when no formula moves, changes or goes", () => {
    const before = withCalcChain(sortedSample());
    const wb = readWorkbook(before);
    const out = writeWorkbook(
      wb,
      ops.setSetting(wb.doc, "freshHours", "24"),
    ) as Uint8Array;
    expect(readZip(out).get("xl/calcChain.xml")).toEqual(
      readZip(before).get("xl/calcChain.xml"),
    );
    expect(text(out, "xl/_rels/workbook.xml.rels")).toContain("calcChain");
    expect(text(out, "[Content_Types].xml")).toContain("calcChain");
  });
});

describe("sheet names of any letters (excel PRD §5)", () => {
  it("shifts a reference to a tracker named in Cyrillic, and leaves another tab's name alone", () => {
    const tracker = worksheetXml(
      sheetDataXml(JOBS).replace(
        '</row><row r="3">',
        '<c r="H2"><f>Данные!B3</f><v>0</v></c></row><row r="3">',
      ),
    );
    const journal = worksheetXml(
      '<sheetData><row r="1"><c r="B1"><f>Трекер!C3</f><v>Offer</v></c></row></sheetData>',
    );
    const bytes = xlsxBytes([
      { name: "Трекер", xml: tracker },
      { name: "Журнал", xml: journal },
    ]);
    const wb = readWorkbook(bytes);
    const sorted = ops.sortDocument(
      ops.ensureFormatting(ops.ensureSchema(wb.doc)),
    ).doc;
    const out = writeWorkbook(wb, sorted) as Uint8Array;
    expect(text(out, "xl/worksheets/sheet2.xml")).toContain("<f>Трекер!C2</f>");
    expect(text(out, "xl/worksheets/sheet1.xml")).toContain("<f>Данные!B3</f>");
  });
});

/** The refusal readWorkbook raises for these bytes, or undefined when it reads them. */
function refusalOf(bytes: Uint8Array): TrackerError | undefined {
  try {
    readWorkbook(bytes);
    return undefined;
  } catch (e) {
    return e as TrackerError;
  }
}

const JOB_ROWS: Value[][] = [
  ["Company", "Title", "Status", "Added on", "Updated on"],
  ["Acme", "Eng", "Applied", null, null],
];

describe("refusals of names and cells (excel PRD §4.4, M8)", () => {
  it("refuses a named range on a tab whose name has an apostrophe, as Excel quotes it", () => {
    const bytes = xlsxBytes(
      [{ name: "Bob's jobs", rows: JOB_ROWS }],
      {},
      {
        workbookExtra:
          "<definedNames><definedName name=\"Pick\">'Bob''s jobs'!$A$3</definedName></definedNames>",
      },
    );
    const refusal = refusalOf(bytes);
    expect(refusal).toMatchObject({ code: "FileUnsupported" });
    expect(String(refusal?.message)).toContain("named range");
  });

  it("refuses a sheet whose cells have no addresses, rather than reading them by position", () => {
    const bytes = xlsxBytes([
      {
        name: "Tracker",
        xml: worksheetXml(
          '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c><c r="B1" t="inlineStr"><is><t>Title</t></is></c></row>' +
            '<row r="2"><c t="inlineStr"><is><t>Acme</t></is></c><c t="inlineStr"><is><t>Eng</t></is></c></row></sheetData>',
        ),
      },
    ]);
    const refusal = refusalOf(bytes);
    expect(refusal).toMatchObject({ code: "FileUnsupported" });
    expect(String(refusal?.message)).toContain(
      "a sheet whose cells have no addresses",
    );
  });
});

describe("the main tab's name (excel PRD §4.4)", () => {
  it("reads the name of the tab the tracker is on", () => {
    expect(
      readWorkbook(xlsxBytes([{ name: "Sheet1", rows: JOB_ROWS }])).mainTab,
    ).toBe("Sheet1");
  });
});
