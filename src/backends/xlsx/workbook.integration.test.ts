import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import * as ops from "@/backends/ops/table-ops";
import {
  sheetDataXml,
  worksheetXml,
  xlsxBytes,
  type SheetSpec,
  type Value,
} from "@@/test/helpers/xlsx";
import { readWorkbook, writeWorkbook } from "./workbook";
import { readZip } from "./zip";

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
    const wb = readWorkbook(sampleFile());
    expect(writeWorkbook(wb, wb.doc)).not.toBeNull(); // the calc flag is added on the first write
    const written = writeWorkbook(wb, wb.doc) as Uint8Array;
    expect(
      writeWorkbook(readWorkbook(written), readWorkbook(written).doc),
    ).toBeNull();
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
