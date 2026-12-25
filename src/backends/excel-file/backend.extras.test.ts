import { describe, expect, it } from "vitest";
import { fakeFileHandle, fakeHandleStore } from "@@/test/fakes/file-handle";
import { baseTables, ref } from "@@/test/contracts/backend/harness";
import { readTables } from "@@/test/helpers/excel-backend";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rels = (items: string[]) =>
  DECL + `<Relationships xmlns="${RELS_NS}">${items.join("")}</Relationships>`;
const rel = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`;

const VML =
  '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
  '<v:shape id="_x0000_s1025"><x:ClientData ObjectType="Note">' +
  "<x:Anchor>1, 15, 2, 10, 3, 15, 4, 4</x:Anchor><x:Row>2</x:Row><x:Column>0</x:Column>" +
  "</x:ClientData></v:shape></xml>";

/** The base tracker with a comment and a link on Acme's row, and a chart on another tab over the job rows. */
async function trackerBytes(): Promise<Uint8Array> {
  const t = baseTables();
  const parts = workbookParts({
    sheets: [
      {
        title: "Tracker",
        rows: t.main,
        extra:
          '<hyperlinks><hyperlink ref="A3" location="Chart!A1" display="Chart"/></hyperlinks><legacyDrawing r:id="rId3"/>',
      },
      { title: "Statuses", rows: t.statuses ?? [] },
      { title: "Settings", rows: t.settings ?? [] },
      { title: "Categories", rows: [] },
      { title: "Chart", rows: [], extra: '<drawing r:id="rId1"/>' },
    ],
  });
  const overrides =
    '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' +
    '<Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>' +
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
    '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>';
  return zipOf({
    ...parts,
    "[Content_Types].xml": (parts["[Content_Types].xml"] ?? "").replace(
      "</Types>",
      `${overrides}</Types>`,
    ),
    "xl/worksheets/_rels/sheet1.xml.rels": rels([
      rel("rId1", "comments", "../comments1.xml"),
      rel("rId3", "vmlDrawing", "../drawings/vmlDrawing1.vml"),
    ]),
    "xl/worksheets/_rels/sheet5.xml.rels": rels([
      rel("rId1", "drawing", "../drawings/drawing1.xml"),
    ]),
    "xl/drawings/_rels/drawing1.xml.rels": rels([
      rel("rId1", "chart", "../charts/chart1.xml"),
    ]),
    "xl/drawings/drawing1.xml":
      DECL +
      `<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="${REL}"><graphicFrame><graphic><graphicData><chart r:id="rId1"/></graphicData></graphic></graphicFrame></wsDr>`,
    "xl/charts/chart1.xml":
      DECL +
      '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:ser>' +
      "<c:cat><c:strRef><c:f>Tracker!$A$2:$A$4</c:f></c:strRef></c:cat>" +
      "<c:val><c:numRef><c:f>Tracker!$A$2:$A$4</c:f></c:numRef></c:val>" +
      "</c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>",
    "xl/comments1.xml":
      DECL +
      `<comments xmlns="${MAIN}"><authors><author>Ann</author></authors><commentList><comment ref="A3" authorId="0"><text><t>keep this</t></text></comment></commentList></comments>`,
    "xl/drawings/vmlDrawing1.vml": VML,
  });
}

/** The comment, link and chart still sit on the row of `company`, and their text and target are kept. */
async function expectKept(
  bytes: Uint8Array,
  company: string,
  lastRow: number,
): Promise<void> {
  const parts = await partsOf(bytes);
  const t = await readTables(bytes);
  const row = t.main.findIndex((r) => r[0] === company) + 1;
  expect(row).toBeGreaterThan(1);
  expect(parts["xl/comments1.xml"]).toContain(
    `<comment ref="A${row}" authorId="0">`,
  );
  expect(parts["xl/comments1.xml"]).toContain("<t>keep this</t>");
  expect(parts["xl/worksheets/sheet1.xml"]).toContain(
    `<hyperlink ref="A${row}" location="Chart!A1"`,
  );
  expect(parts["xl/drawings/vmlDrawing1.vml"]).toContain(
    `<x:Row>${row - 1}</x:Row>`,
  );
  expect(parts["xl/charts/chart1.xml"]).toContain(`Tracker!$A$2:$A$${lastRow}`);
}

describe("comment, link and chart keep their rows", () => {
  it("keeps them through insert, status change, edit and undo", async () => {
    const handle = fakeFileHandle({
      name: "t.xlsx",
      bytes: await trackerBytes(),
    });
    const backend = new ExcelBackend(
      new TrackerFile(fakeHandleStore({ f1: handle }), "f1"),
      {
        today: () => "2026-03-15",
        formatOnLoad: false,
      },
    );
    await expectKept(handle.bytes(), "Acme", 4);
    await backend.insertRow({
      company: "Hooli",
      title: "Dev",
      status: "Saved",
    });
    await expectKept(handle.bytes(), "Acme", 5);
    const moved = await backend.setStatus(
      ref("Acme", "Engineer", 3),
      "Tech interview",
      ["Applied"],
    );
    await expectKept(handle.bytes(), "Acme", 5);
    await backend.updateCells(
      ref("Acme", "Engineer", moved.ref.rowNumber),
      { Notes: "edited" },
      {},
    );
    await expectKept(handle.bytes(), "Acme", 5);
    await backend.undoStatus(moved.ref, moved.transition.undo, "2026-03-01", [
      "Tech interview",
    ]);
    await expectKept(handle.bytes(), "Acme", 5);
  });
});
