import { describe, expect, it } from "vitest";
import { workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { Workbook } from "./book/workbook";
import { readDocument } from "./document";

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A tracker tab: header, then one job whose "Added on" cell holds the given date cell markup. */
async function tracker(dateCell: string): Promise<Workbook> {
  const xml =
    `${DECL}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>` +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c>' +
    '<c r="B1" t="inlineStr"><is><t>Added on</t></is></c></row>' +
    `<row r="2"><c r="A2" t="inlineStr"><is><t>Acme</t></is></c>${dateCell}</row>` +
    "</sheetData></worksheet>";
  const parts = {
    ...workbookParts({ sheets: [{ title: "Tracker", rows: [] }] }),
    "xl/worksheets/sheet1.xml": xml,
  };
  return Workbook.open(await zipOf(parts));
}

describe("readDocument: date cells", () => {
  it("reads a text date with a time as its day", async () => {
    const book = await tracker(
      '<c r="B2" t="d"><v>2026-12-01T00:00:00</v></c>',
    );
    expect(readDocument(book).tables.main[1]?.[1]).toBe("2026-12-01");
  });

  it("keeps a plain text date as it is", async () => {
    const book = await tracker('<c r="B2" t="d"><v>2026-12-01</v></c>');
    expect(readDocument(book).tables.main[1]?.[1]).toBe("2026-12-01");
  });
});
