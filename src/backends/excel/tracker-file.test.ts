import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { statusesTable } from "@/tracker/tabs";
import { SEED_LABELS } from "@/tracker/labels";
import { FakeFile } from "@@/test/helpers/file-handle";
import { excelBackend, readTables } from "@@/test/helpers/excel-backend";
import { must } from "@@/test/helpers/must";
import {
  makeXlsx,
  openPackage,
  partNames,
  partText,
  type TabSpec,
  type WorkbookSpec,
} from "@@/test/helpers/xlsx";
import { rowKey } from "@/tracker/keys";
import { TrackerFile } from "./tracker-file";

const HEADER = [
  "Company",
  "Title",
  "Status",
  "Updated on",
  "Link",
  "Score",
  "Twice",
];
// Sorted: Offer, Applied, Applied, Closed.
const JOBS = [
  ["Acme", "Engineer", "Offer", 46000, "https://a.example/1", 3, "=F2*2|6"],
  ["Globex", "Designer", "Applied", 46010, "Posting", 5, "=F3*2|10"],
  ["Initech", "Analyst", "Applied", 46005, "", 7, "=F4*2|14"],
  ["Umbrella", "Tester", "Rejected", 46001, "", 1, "=F5*2|2"],
];

const jobs = (tab: Partial<TabSpec> = {}): TabSpec => ({
  name: "Tracker",
  rows: [HEADER, ...JOBS],
  ...tab,
});
const LABELS: TabSpec = { name: "Statuses", rows: statusesTable(SEED_LABELS) };

/** A tracker with this content; sorting on load only, so the parts under test stay easy to read. */
async function tracker(spec: Partial<WorkbookSpec> = {}) {
  const file = new FakeFile(
    "t.xlsx",
    await makeXlsx({ tabs: [jobs(), LABELS], ...spec }),
  );
  const backend = excelBackend(file, {
    today: () => "2026-12-20",
    formatOnLoad: false,
  });
  const main = () => partText(file.bytes, "xl/worksheets/sheet1.xml");
  return { file, backend, main };
}

/** Umbrella (row 5) becomes an offer: it goes to row 2, the others move down one. */
const promote = (b: Awaited<ReturnType<typeof tracker>>["backend"]) =>
  b.setStatus({ key: rowKey("Umbrella", "Tester"), rowNumber: 5 }, "Offer", [
    "Rejected",
  ]);
const add = (b: Awaited<ReturnType<typeof tracker>>["backend"]) =>
  b.insertRow({ company: "Hooli", title: "Dev", status: "Saved" });

const refused = async (spec: Partial<WorkbookSpec>): Promise<string> => {
  const { file, backend } = await tracker(spec);
  const before = file.bytes;
  const error = await backend.load().then(
    () => null,
    (e: unknown) => e as Error & { code: string },
  );
  expect(error?.code).toBe("FileProblem");
  expect(file.bytes).toBe(before);
  return must(error?.message);
};

describe("moving rows", () => {
  it("takes formulas, values and row settings along", async () => {
    const { file, backend } = await tracker();
    const moved = await promote(backend);
    expect(moved.ref.rowNumber).toBe(2);
    const { main } = await readTables(file.bytes);
    expect(main.map((r) => r[0])).toEqual([
      "Company",
      "Umbrella",
      "Acme",
      "Globex",
      "Initech",
    ]);
    const cells = (await TrackerFile.open(file.bytes)).main.formulas();
    expect(cells.map((c) => c.text)).toEqual(["F2*2", "F3*2", "F4*2", "F5*2"]);
    expect(main.map((r) => r[6])).toEqual(["Twice", 2, 6, 10, 14]);
  });

  it("points other tabs, named ranges and charts at the same jobs", async () => {
    const chart =
      '<c:chartSpace xmlns:c="c"><c:ser><c:cat><c:strRef><c:f>Tracker!$A$2:$A$5</c:f></c:strRef></c:cat><c:tx><c:strRef><c:f>Tracker!$A$5</c:f></c:strRef></c:tx></c:ser></c:chartSpace>';
    const { file, backend } = await tracker({
      tabs: [
        jobs(),
        LABELS,
        {
          name: "Stats",
          rows: [
            ["=COUNTA(Tracker!A2:A5)|4", "=Tracker!A5&A5|Umbrella"],
            ["=SUM(Tracker!F:F)|16", "=SUM(Tracker!$F$2:$F$100)|16"],
          ],
        },
      ],
      workbook:
        '<definedNames><definedName name="Best">Tracker!$A$2</definedName><definedName name="All">Tracker!$A$1:$G$5</definedName></definedNames>',
      parts: { "xl/charts/chart1.xml": { xml: chart } },
    });
    await promote(backend);
    const stats = () => partText(file.bytes, "xl/worksheets/sheet3.xml");
    expect(await stats()).toContain("<f>COUNTA(Tracker!A2:A5)</f>");
    expect(await stats()).toContain("<f>Tracker!A2&amp;A5</f>");
    const book = () => partText(file.bytes, "xl/workbook.xml");
    expect(await book()).toContain('name="Best">Tracker!$A$3<');
    expect(await book()).toContain('name="All">Tracker!$A$1:$G$5<');
    const saved = () => partText(file.bytes, "xl/charts/chart1.xml");
    expect(await saved()).toContain("<c:f>Tracker!$A$2</c:f>");
    expect(await saved()).toContain("<c:f>Tracker!$A$2:$A$5</c:f>");

    // A list of all jobs takes in a new one.
    await add(backend);
    expect(await stats()).toContain("<f>COUNTA(Tracker!A2:A6)</f>");
    expect(await stats()).toContain("<f>SUM(Tracker!$F$2:$F$100)</f>");
    expect(await book()).toContain('name="All">Tracker!$A$1:$G$6<');
    expect(await saved()).toContain("<c:f>Tracker!$A$2:$A$6</c:f>");
    expect(await book()).toContain('fullCalcOnLoad="1"');
  });

  it("writes shared formulas out and drops the calculation order", async () => {
    const { file, backend, main } = await tracker({
      tabs: [
        jobs({
          rows: [HEADER, ...JOBS.map((r) => r.slice(0, 6))],
        }),
        LABELS,
      ],
      workbookRels: [
        { id: "rIdCalc", kind: "calcChain", target: "calcChain.xml" },
      ],
      parts: { "xl/calcChain.xml": { xml: "<calcChain/>", type: "calc" } },
    });
    const zip = await openPackage(file.bytes);
    const sheet = zip.xml("xl/worksheets/sheet1.xml");
    must(sheet.first("sheetData"))
      .all("row")
      .slice(1)
      .forEach((row, i) => {
        const c = row.add(row.make("c", { r: `H${i + 2}` }));
        const f = c.add(c.make("f", { t: "shared", si: 0 }));
        if (i === 0) f.set("ref", "H2:H5").setText("F2+1");
        c.add(c.make("v")).setText("0");
      });
    zip.touch("xl/worksheets/sheet1.xml");
    file.set(await zip.save());
    await promote(backend);
    expect(await main()).not.toContain('t="shared"');
    const found = [...(await main()).matchAll(/<f>(F\d\+1)<\/f>/g)];
    expect(found.map((m) => m[1])).toEqual(["F2+1", "F3+1", "F4+1", "F5+1"]);
    expect(partNames(file.bytes)).not.toContain("xl/calcchain.xml");
    expect(
      await partText(file.bytes, "xl/_rels/workbook.xml.rels"),
    ).not.toContain("calcChain");
  });

  it("takes links, comments, one-row merges and the user's formats along", async () => {
    const vml =
      '<xml xmlns:v="v" xmlns:x="x"><v:shape><v:textbox><br></v:textbox><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 3, 2, 4, 15, 7, 4</x:Anchor><x:Row>4</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>';
    const { file, backend, main } = await tracker({
      tabs: [
        jobs({
          after:
            '<mergeCells count="1"><mergeCell ref="I5:J5"/></mergeCells>' +
            '<conditionalFormatting sqref="A4:C5"><cfRule type="expression" dxfId="0" priority="1"><formula>$F4&gt;5</formula></cfRule></conditionalFormatting>' +
            '<conditionalFormatting sqref="F2:F5"><cfRule type="cellIs" dxfId="0" priority="2" operator="greaterThan"><formula>4</formula></cfRule></conditionalFormatting>' +
            '<dataValidations count="1"><dataValidation type="whole" sqref="F5"><formula1>0</formula1></dataValidation></dataValidations>' +
            '<hyperlinks><hyperlink ref="A5" r:id="rId9"/><hyperlink ref="B2" location="Tracker!A5"/></hyperlinks>' +
            '<legacyDrawing r:id="rId8"/>',
          rels: [
            { id: "rId7", kind: "comments", target: "../comments1.xml" },
            {
              id: "rId8",
              kind: "vmlDrawing",
              target: "../drawings/vmlDrawing1.vml",
            },
            {
              id: "rId9",
              kind: "hyperlink",
              target: "https://u.example",
              external: true,
            },
          ],
        }),
        LABELS,
      ],
      dxfs: ["<dxf><font><b/></font></dxf>"],
      parts: {
        "xl/comments1.xml": {
          xml: '<comments><commentList><comment ref="A5" authorId="0"><text/></comment></commentList></comments>',
        },
        "xl/drawings/vmlDrawing1.vml": { xml: vml },
      },
    });
    await promote(backend);
    const xml = await main();
    expect(xml).toContain('<mergeCell ref="I2:J2"/>');
    // Rows 4 and 5 are now 5 and 2: the rule starts two rows higher, and so does its formula.
    expect(xml).toContain(
      '<conditionalFormatting sqref="A2:C2 A5:C5"><cfRule type="expression" dxfId="0" priority="1"><formula>$F2&gt;5</formula>',
    );
    expect(xml).toContain('<conditionalFormatting sqref="F2:F5">');
    expect(xml).toContain('<dataValidation type="whole" sqref="F2">');
    expect(xml).toContain('<hyperlink ref="A2" r:id="rId9"/>');
    expect(xml).toContain('<hyperlink ref="B3" location="Tracker!A2"/>');
    expect(await partText(file.bytes, "xl/comments1.xml")).toContain(
      '<comment ref="A2"',
    );
    const notes = await partText(file.bytes, "xl/drawings/vmldrawing1.vml");
    expect(notes).toContain("<x:Row>1</x:Row>");
    expect(notes).toContain("<x:Anchor>2, 15, 0, 2, 4, 15, 4, 4</x:Anchor>");
    expect(notes).toContain("<br>");

    await add(backend);
    expect(await main()).toContain('<conditionalFormatting sqref="F2:F6">');
  });

  it("grows a table and the filter with a new job", async () => {
    const { file, backend, main } = await tracker({
      tabs: [
        jobs({
          after:
            '<autoFilter ref="A1:G5"/><tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
          rels: [{ id: "rId1", kind: "table", target: "../tables/table1.xml" }],
        }),
        LABELS,
      ],
      parts: {
        "xl/tables/table1.xml": {
          xml: '<table id="1" name="Jobs" ref="A1:G5" totalsRowShown="0"><autoFilter ref="A1:G5"/></table>',
        },
      },
    });
    const ref = await add(backend);
    expect(ref.rowNumber).toBe(3);
    expect(await main()).toContain('<autoFilter ref="A1:G6"/>');
    expect(await partText(file.bytes, "xl/tables/table1.xml")).toContain(
      'ref="A1:G6" totalsRowShown="0"><autoFilter ref="A1:G6"/>',
    );
    expect(await partText(file.bytes, "xl/workbook.xml")).toContain(
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">\'Tracker\'!$A$1:$G$6</definedName>',
    );
  });

  it("copies every part it has no business with byte for byte", async () => {
    const { file, backend } = await tracker({
      parts: { "xl/media/note.xml": { xml: "<odd  spacing = 'kept'/>" } },
    });
    await promote(backend);
    expect(await partText(file.bytes, "xl/media/note.xml")).toContain(
      "<odd  spacing = 'kept'/>",
    );
  });
});

describe("a new job", () => {
  it("goes under the last job, above a line of totals, which keeps counting", async () => {
    const { file, backend } = await tracker({
      tabs: [
        jobs({
          rows: [HEADER, ...JOBS, ["", "", "", "", "", "=SUM(F2:F5)|16"]],
          styles: { D2: 1, F2: 2 },
        }),
        LABELS,
      ],
      xfs: [
        '<xf numFmtId="14" fontId="0" fillId="0" borderId="0"/>',
        '<xf numFmtId="4" fontId="0" fillId="0" borderId="0"/>',
      ],
    });
    const ref = await add(backend);
    const tracked = await TrackerFile.open(file.bytes);
    const { main } = tracked.document().tables;
    expect(main).toHaveLength(7);
    expect(main[ref.rowNumber - 1]?.slice(0, 4)).toEqual([
      "Hooli",
      "Dev",
      "Saved",
      46376,
    ]);
    // It looks like the first job: its date format and number format.
    expect(tracked.main.style(ref.rowNumber, 3)).toBe(1);
    expect(tracked.main.style(ref.rowNumber, 5)).toBe(2);
    const total = tracked.main.formulas().find((f) => f.row === 7);
    expect(total?.text).toBe("SUM(F2:F6)");
  });

  it("uses a row whose formulas were filled down in advance", async () => {
    const { file, backend } = await tracker({
      tabs: [
        jobs({
          rows: [
            HEADER,
            ...JOBS,
            ["", "", "", "", "", "", "=F6*2|0"],
            ["", "", "", "", "", "", "=F7*2|0"],
          ],
        }),
        LABELS,
      ],
    });
    const ref = await add(backend);
    const tracked = await TrackerFile.open(file.bytes);
    const formula = (row: number) =>
      tracked.main.formulas().find((f) => f.row === row)?.text;
    expect(formula(ref.rowNumber)).toBe(`F${ref.rowNumber}*2`);
    expect(formula(7)).toBe("F7*2");
    expect(tracked.main.formulas()).toHaveLength(6);
  });

  it("starts an empty tracker at row 2", async () => {
    const { file, backend } = await tracker({
      tabs: [jobs({ rows: [HEADER], after: '<autoFilter ref="A1:G1"/>' })],
    });
    expect((await add(backend)).rowNumber).toBe(2);
    expect((await add(backend).catch((e: Error) => e.message)) as string).toBe(
      "This job is already in the tracker.",
    );
    expect(await partText(file.bytes, "xl/worksheets/sheet1.xml")).toContain(
      '<autoFilter ref="A1:G2"/>',
    );
  });
});

describe("links of edited cells", () => {
  const linked = () =>
    tracker({
      tabs: [
        jobs({
          after:
            '<hyperlinks><hyperlink ref="E2" r:id="rId1"/><hyperlink ref="E3" r:id="rId2"/><hyperlink ref="B2" r:id="rId3"/></hyperlinks>',
          rels: [
            ["rId1", "https://a.example/1/"],
            ["rId2", "https://hidden.example"],
            ["rId3", "https://title.example"],
          ].map(([id = "", target = ""]) => ({
            id,
            kind: "hyperlink",
            target,
            external: true,
          })),
        }),
        LABELS,
      ],
    });
  const targets = async (file: FakeFile) => {
    const pkg = await openPackage(file.bytes);
    const part = "xl/worksheets/sheet1.xml";
    const rels = new Map(pkg.rels(part).map((r) => [r.id, r.target]));
    return Object.fromEntries(
      (pkg.xml(part).first("hyperlinks")?.elements() ?? []).map((h) => [
        h.get("ref"),
        rels.get(h.getPrefixed("id") ?? ""),
      ]),
    );
  };

  it("follow the new text, and go when it is no link", async () => {
    const { file, backend } = await linked();
    await backend.updateCells(
      { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
      { Link: "https://new.example", Title: "Lead" },
      {},
    );
    await backend.updateCells(
      { key: rowKey("Globex", "Designer"), rowNumber: 3 },
      { Link: "" },
      {},
    );
    expect(await targets(file)).toEqual({
      E2: "https://new.example",
      B2: "https://title.example",
    });
  });
});

describe("files a save could not keep right", () => {
  const says = (what: string): string =>
    `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;
  const other = (formula: string): Partial<WorkbookSpec> => ({
    tabs: [jobs(), LABELS, { name: "Stats", rows: [[formula]] }],
  });

  it.each<[string, Partial<WorkbookSpec>]>([
    [
      "a formula that uses only some of the job rows",
      other("=SUM(Tracker!F2:F4)|1"),
    ],
    [
      "a formula that uses only some of the job rows",
      other("=SUM(Tracker!F3:F100)|1"),
    ],
    [
      "a formula that uses only some of the job rows",
      other("=SUM(Statuses:Tracker!A2:A5)|1"),
    ],
    [
      "a named range that covers only some of the job rows",
      {
        workbook:
          '<definedNames><definedName name="Some">Tracker!$A$2:$A$3</definedName></definedNames>',
      },
    ],
    [
      "a named range that moves with the cell using it",
      {
        workbook:
          '<definedNames><definedName name="Here">Tracker!$A2</definedName></definedNames>',
      },
    ],
    [
      "a chart that shows only some of the job rows",
      {
        parts: {
          "xl/charts/chart1.xml": {
            xml: '<c:c xmlns:c="c"><c:f>Tracker!$A$2:$A$4</c:f></c:c>',
          },
        },
      },
    ],
    [
      "a pivot table that uses only some of the job rows",
      {
        parts: {
          "xl/pivotCache/pivotCacheDefinition1.xml": {
            xml: '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:G3" sheet="Tracker"/></cacheSource></pivotCacheDefinition>',
          },
        },
      },
    ],
    [
      "cells merged across several job rows",
      {
        tabs: [
          jobs({ after: '<mergeCells><mergeCell ref="I2:I3"/></mergeCells>' }),
          LABELS,
        ],
      },
    ],
    [
      "a pivot table on the tab with your jobs",
      {
        tabs: [
          jobs({ rels: [{ id: "rId1", kind: "pivotTable", target: "p.xml" }] }),
          LABELS,
        ],
      },
    ],
    [
      "a table with a total row",
      {
        tabs: [
          jobs({ rels: [{ id: "rId1", kind: "table", target: "../t.xml" }] }),
          LABELS,
        ],
        parts: {
          "xl/t.xml": { xml: '<table ref="A1:G5" totalsRowCount="1"/>' },
        },
      },
    ],
    [
      "macros",
      { workbookRels: [{ id: "x", kind: "vbaProject", target: "vba.bin" }] },
    ],
    [
      "the change history of a shared workbook",
      {
        workbookRels: [
          { id: "x", kind: "revisionHeaders", target: "revisions/h.xml" },
        ],
      },
    ],
  ])("contain %s", async (what, spec) => {
    expect(await refused(spec)).toBe(says(what));
  });

  it("does not refuse references that stay right", async () => {
    for (const formula of [
      "=OFFSET(Tracker!$A$2,0,0,COUNTA(Tracker!$A:$A)-1)",
      "=SUM(Tracker!$F$2:INDEX(Tracker!$F:$F,9))",
      "=VLOOKUP(1,Tracker!A1:G5,2)",
      "=SUM(Tracker!A2:H2)",
      "=SUM(F2:F3)",
      '=INDIRECT("Tracker!A3:A4")',
    ]) {
      const { backend } = await tracker(other(`${formula}|0`));
      await expect(backend.load(), formula).resolves.toBeDefined();
    }
  });

  it("keeps the first row as the start of a list that grows", async () => {
    const { file, backend } = await tracker(
      other("=OFFSET(Tracker!$A$2,0,0,COUNTA(Tracker!$A:$A)-1)|0"),
    );
    await promote(backend);
    expect(await partText(file.bytes, "xl/worksheets/sheet3.xml")).toContain(
      "OFFSET(Tracker!$A$2,0,0",
    );
  });

  it("a page setting over some rows is not a reference to jobs", async () => {
    const { file, backend } = await tracker({
      workbook:
        '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Tracker!$A$1:$C$3</definedName></definedNames>',
    });
    await promote(backend);
    expect(await partText(file.bytes, "xl/workbook.xml")).toContain(
      "Tracker!$A$1:$C$3",
    );
  });
});
