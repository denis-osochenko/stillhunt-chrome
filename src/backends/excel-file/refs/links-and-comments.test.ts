import { describe, expect, it } from "vitest";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { Workbook } from "../book/workbook";
import { RowMap } from "./row-map";
import { checkRows, moveRows } from "./move-refs";

type Parts = Record<string, string>;

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

function sheet(rows: string, after = ""): string {
  return (
    DECL +
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>${rows}</sheetData>${after}</worksheet>`
  );
}

/** A header and three job rows; the Link column is A. */
const JOBS =
  '<row r="1"><c r="A1" t="inlineStr"><is><t>Link</t></is></c></row>' +
  '<row r="2"><c r="A2" t="inlineStr"><is><t>Ann</t></is></c></row>' +
  '<row r="3"><c r="A3" t="inlineStr"><is><t>Bob</t></is></c></row>' +
  '<row r="4"><c r="A4" t="inlineStr"><is><t>Cy</t></is></c></row>';

/** A web link on the job in row 3: the target is the address, the location its fragment. */
function webLink(location: string): Parts {
  const after = `<hyperlinks><hyperlink ref="A3" r:id="rId1" location="${location}" display="Bob"/></hyperlinks>`;
  const rels =
    `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${REL}/hyperlink" ` +
    'Target="https://acme.com/careers" TargetMode="External"/></Relationships>';
  return {
    ...workbookParts({
      sheets: [
        { title: "Tracker", rows: [] },
        { title: "Other", rows: [["x"]] },
      ],
    }),
    "xl/worksheets/sheet1.xml": sheet(JOBS, after),
    "xl/worksheets/_rels/sheet1.xml.rels": rels,
    "xl/worksheets/sheet2.xml": sheet(
      '<row r="1"><c r="A1"><v>1</v></c></row>',
    ),
  };
}

async function moved(parts: Parts, map: RowMap): Promise<Parts> {
  const book = await Workbook.open(await zipOf(parts));
  moveRows(book, map);
  return partsOf(await book.save());
}

async function refusal(parts: Parts): Promise<string | null> {
  const book = await Workbook.open(await zipOf(parts));
  try {
    checkRows(book);
    return null;
  } catch (e) {
    if (e instanceof TrackerError) return e.message;
    throw e;
  }
}

describe("moveRows: web links keep their fragment", () => {
  it("keeps the location of a web link after two inserts", async () => {
    const once = await moved(webLink("/jobs/R1234"), new RowMap(4, true));
    const twice = await moved(once, new RowMap(5, true));
    expect(twice["xl/worksheets/sheet1.xml"]).toContain(
      'location="/jobs/R1234"',
    );
  });

  it("loads a web link whose fragment is not a cell reference", async () => {
    expect(await refusal(webLink("/job/id:12"))).toBeNull();
  });

  it("still moves the cell of a web link with its row", async () => {
    const out = await moved(webLink("/jobs/R1234"), new RowMap(4, true));
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<hyperlink ref="A4" r:id="rId1" location="/jobs/R1234" display="Bob"/>',
    );
  });
});

describe("checkRows: a VML anchor that cannot be read", () => {
  /** A note on row 1 whose anchor has five numbers, so it cannot be kept right. */
  function noteBook(anchor: string): Parts {
    const vml =
      '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      `<v:shape><x:ClientData ObjectType="Note"><x:Anchor>${anchor}</x:Anchor>` +
      "<x:Row>0</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>";
    const rels =
      DECL +
      `<Relationships xmlns="${RELS_NS}"><Relationship Id="rId3" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/></Relationships>`;
    return {
      ...workbookParts({ sheets: [{ title: "Tracker", rows: [] }] }),
      "xl/worksheets/sheet1.xml": sheet(JOBS, '<legacyDrawing r:id="rId3"/>'),
      "xl/worksheets/_rels/sheet1.xml.rels": rels,
      "xl/drawings/vmlDrawing1.vml": vml,
    };
  }

  it("refuses an anchor of five numbers before any row moves", async () => {
    expect(await refusal(noteBook("1, 15, 0, 10, 3"))).toBe(
      `it contains a drawing it can't read, which ${PRODUCT_NAME} can't keep safely`,
    );
  });
});
