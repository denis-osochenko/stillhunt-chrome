import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { statusesTable } from "@/tracker/tabs";
import { excelBackend } from "@@/test/helpers/excel-backend";
import { FakeFile } from "@@/test/helpers/file-handle";
import {
  makeXlsx,
  openPackage,
  partText,
  type TabSpec,
  type WorkbookSpec,
} from "@@/test/helpers/xlsx";
import { parseXml } from "./ooxml/xml";

// Everything a user can hang on a job row, one kind at a time.
// Rows 2-5 are sorted; `promote` sends row 5 to row 2 and 2-4 down by one, `add` puts a job in row 3.
const jobs = (tab: Partial<TabSpec> = {}): TabSpec => ({
  name: "Tracker",
  rows: [
    ["Company", "Title", "Status", "Updated on"],
    ["Acme", "Engineer", "Offer", 46000],
    ["Globex", "Designer", "Applied", 46010],
    ["Initech", "Analyst", "Applied", 46005],
    ["Umbrella", "Tester", "Rejected", 46001],
  ],
  ...tab,
});
const LABELS: TabSpec = { name: "Statuses", rows: statusesTable(SEED_LABELS) };

/** `formulas`: whole `<f>` elements by cell, for the kinds that need attributes. */
type Tab = Partial<TabSpec> & { formulas?: Record<string, string> };
const ARRAY = (ref: string) => `<f t="array" ref="${ref}">LEN(A5:B5)</f>`;

async function tracker(
  { formulas = {}, ...tab }: Tab,
  { tabs = [], ...rest }: Partial<WorkbookSpec>,
) {
  const file = new FakeFile(
    "t.xlsx",
    await makeXlsx({ tabs: [jobs(tab), LABELS, ...tabs], ...rest }),
  );
  const part = "xl/worksheets/sheet1.xml";
  for (const [ref, f] of Object.entries(formulas)) {
    const pkg = await openPackage(file.bytes);
    const at = Number(ref.replace(/\D/g, "")) - 1;
    const row = pkg.xml(part).first("sheetData")?.all("row")[at];
    const old = row?.all("c").find((c) => c.get("r") === ref);
    if (old !== undefined) row?.remove(old);
    row?.add(parseXml(`<c r="${ref}">${f}<v>8</v></c>`).root);
    pkg.touch(part);
    file.set(await pkg.save());
  }
  const backend = excelBackend(file, {
    today: () => "2026-12-20",
    formatOnLoad: false,
  });
  return {
    part: (name: string) => partText(file.bytes, name),
    main: () => partText(file.bytes, part),
    load: () => backend.load(),
    move: (company: string, title: string, from: string, to: string) =>
      backend.setStatus({ key: rowKey(company, title), rowNumber: 2 }, to, [
        from,
      ]),
    promote: () =>
      backend.setStatus(
        { key: rowKey("Umbrella", "Tester"), rowNumber: 5 },
        "Offer",
        ["Rejected"],
      ),
    add: () =>
      backend.insertRow({ company: "Hooli", title: "Dev", status: "Saved" }),
  };
}

/** An anchored object; rows are numbered as on screen. */
const anchor = (name: string, from: number, to: number | null, kind = "pic") =>
  `<d:${to === null ? "one" : "two"}CellAnchor><d:from><d:row>${from - 1}</d:row></d:from>${
    to === null
      ? ""
      : `<d:to><d:row>${to - 1}</d:row><d:rowOff>9</d:rowOff></d:to>`
  }<d:${kind} name="${name}"/></d:${to === null ? "one" : "two"}CellAnchor>`;
/** First and last row of each object, by name. */
const places = (xml: string): Record<string, number[]> =>
  Object.fromEntries(
    [...xml.matchAll(/CellAnchor>(.*?)<\/d:(?:one|two)CellAnchor>/g)].map(
      ([, body = ""]) => [
        /name="(\w+)"/.exec(body)?.[1] ?? "",
        [...body.matchAll(/<d:row>(\d+)</g)].map((m) => Number(m[1]) + 1),
      ],
    ),
  );

describe("shared formulas", () => {
  const group = (col: string, formula: string) => ({
    [`${col}2`]: `<f t="shared" ref="${col}2:${col}5" si="0">${formula}</f>`,
    [`${col}3`]: '<f t="shared" si="0"/>',
    [`${col}4`]: '<f t="shared" si="0"/>',
    [`${col}5`]: '<f t="shared" si="0"/>',
  });
  const written = (xml: string): Record<string, string> =>
    Object.fromEntries(
      [...xml.matchAll(/<c r="(\w+)"[^>]*>(<f[^>]*\/>|<f.*?<\/f>)/g)].map(
        ([, ref = "", f = ""]) => [ref, f],
      ),
    );

  it("that point at another tab go with their jobs", async () => {
    const t = await tracker(
      { formulas: group("E", "Contacts!B2") },
      { tabs: [{ name: "Contacts", rows: [["Who"], ["Ann"]] }] },
    );
    await t.promote();
    expect(written(await t.main())).toEqual({
      E2: "<f>Contacts!B5</f>",
      E3: "<f>Contacts!B2</f>",
      E4: "<f>Contacts!B3</f>",
      E5: "<f>Contacts!B4</f>",
    });
  });

  it("keep their text when the first cell of the group is overwritten", async () => {
    const t = await tracker({ formulas: group("D", "46000+LEN(A2)") }, {});
    await t.move("Acme", "Engineer", "Offer", "Accepted");
    const left = Object.entries(written(await t.main()));
    expect(left).toHaveLength(3);
    for (const [ref, f] of left)
      expect(f).toBe(`<f>46000+LEN(A${ref.slice(1)})</f>`);
  });
});

describe("pictures", () => {
  it("go with their job when they stand in one row; larger ones and charts stay", async () => {
    const t = await tracker(
      { rels: [{ id: "r1", kind: "drawing", target: "../drawings/d.xml" }] },
      {
        parts: {
          "xl/drawings/d.xml": {
            xml: `<d:wsDr xmlns:d="d">${[
              anchor("logo", 5, 5),
              anchor("large", 2, 4),
              anchor("chart", 3, 3, "graphicFrame"),
              anchor("below", 9, 12),
              anchor("floating", 5, null),
            ].join("")}</d:wsDr>`,
          },
        },
      },
    );
    await t.promote();
    expect(places(await t.part("xl/drawings/d.xml"))).toEqual({
      logo: [2, 2],
      large: [2, 4],
      chart: [3, 3],
      below: [9, 12],
      floating: [5],
    });
  });

  it("larger ones and charts right under the jobs stay when a new job takes that row", async () => {
    const t = await tracker(
      { rels: [{ id: "r1", kind: "drawing", target: "../drawings/d.xml" }] },
      {
        parts: {
          "xl/drawings/d.xml": {
            xml: `<d:wsDr xmlns:d="d">${[
              anchor("chart", 6, 20, "graphicFrame"),
              anchor("small", 6, 6, "graphicFrame"),
              anchor("large", 6, 9),
              anchor("floating", 6, null),
            ].join("")}</d:wsDr>`,
          },
        },
      },
    );
    expect((await t.add()).rowNumber).toBeLessThan(6);
    expect(places(await t.part("xl/drawings/d.xml"))).toEqual({
      chart: [6, 20],
      small: [6, 6],
      large: [6, 9],
      floating: [6],
    });
  });

  it("under the jobs make room together with their rows", async () => {
    const [header = [], ...rest] = jobs().rows ?? [];
    const t = await tracker(
      {
        // Row 6 holds a total, so a new job pushes it down.
        rows: [[...header, "Score"], ...rest, ["", "", "", "", 4]],
        rels: [{ id: "r1", kind: "drawing", target: "../drawings/d.xml" }],
      },
      {
        parts: {
          "xl/drawings/d.xml": {
            xml: `<d:wsDr xmlns:d="d">${anchor("below", 9, 12)}</d:wsDr>`,
          },
        },
      },
    );
    await t.add();
    expect(places(await t.part("xl/drawings/d.xml"))).toEqual({
      below: [10, 13],
    });
  });
});

describe("cells and areas of the tab with the jobs", () => {
  it("threaded comments, watched cells and protected ranges follow their job", async () => {
    const t = await tracker(
      {
        after:
          '<protectedRanges><protectedRange name="mine" sqref="A5:B5"/></protectedRanges><cellWatches><cellWatch r="C5"/></cellWatches>',
        rels: [
          { id: "r1", kind: "threadedComment", target: "../threads/t.xml" },
        ],
      },
      {
        parts: {
          "xl/threads/t.xml": {
            xml: '<ThreadedComments><threadedComment ref="B5"/><threadedComment ref="A1"/></ThreadedComments>',
          },
        },
      },
    );
    await t.promote();
    const xml = await t.main();
    expect(xml).toContain('<protectedRange name="mine" sqref="A2:B2"/>');
    expect(xml).toContain('<cellWatch r="C2"/>');
    expect(await t.part("xl/threads/t.xml")).toContain(
      '<threadedComment ref="B2"/><threadedComment ref="A1"/>',
    );
  });

  it("a one-row array formula moves whole", async () => {
    const t = await tracker({ formulas: { F5: ARRAY("F5:G5") } }, {});
    await t.promote();
    expect(await t.main()).toContain(
      '<c r="F2"><f t="array" ref="F2:G2">LEN(A2:B2)</f>',
    );
  });

  it("marks of cells to be left alone follow their cell", async () => {
    const t = await tracker(
      { after: '<ignoredErrors><ignoredError sqref="F5"/></ignoredErrors>' },
      {},
    );
    await t.promote();
    expect(await t.main()).toContain('<ignoredError sqref="F2"/>');
  });

  it("the limits of a colour scale keep pointing at their cells", async () => {
    const scale = (sqref: string, limit: string) =>
      `<conditionalFormatting sqref="${sqref}"><cfRule type="colorScale" priority="1"><colorScale><cfvo type="formula" val="${limit}"/><cfvo type="max"/></colorScale></cfRule></conditionalFormatting>`;
    const t = await tracker({ after: scale("D2:D5", "$D$5") }, {});
    await t.promote();
    expect(await t.main()).toContain('val="$D$2"');
  });

  it("formats of the extension list move their area and their formula", async () => {
    const t = await tracker(
      {
        after:
          '<extLst><ext xmlns:x14="x14" xmlns:xm="xm"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" priority="1"><xm:f>$D5&gt;Statuses!$A$1</xm:f></x14:cfRule><xm:sqref>A5:C5</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>',
      },
      {},
    );
    await t.promote();
    const xml = await t.main();
    expect(xml).toContain("<xm:sqref>A2:C2</xm:sqref>");
    expect(xml).toContain("<xm:f>$D2&gt;Statuses!$A$1</xm:f>");
  });

  it("the sorted area of the filter grows with the jobs, and its hidden name with it", async () => {
    const t = await tracker(
      {
        after:
          '<autoFilter ref="A1:D5"/><sortState ref="A2:D5"><sortCondition ref="D2:D5"/></sortState>',
      },
      {
        workbook:
          '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$D$5</definedName></definedNames>',
      },
    );
    await t.add();
    const xml = await t.main();
    expect(xml).toContain('<autoFilter ref="A1:D6"/>');
    expect(xml).toContain(
      '<sortState ref="A2:D6"><sortCondition ref="D2:D6"/>',
    );
    const names = (await t.part("xl/workbook.xml")).match(
      /_FilterDatabase"[^>]*>[^<]*/g,
    );
    expect(names).toHaveLength(1);
    expect(names?.[0]).toContain("$A$1:$D$6");
  });
});

describe("other tabs and objects that show jobs", () => {
  const sparkline = (source: string) =>
    `<extLst><ext xmlns:x14="x14" xmlns:xm="xm"><x14:sparklineGroups><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>${source}</xm:f><xm:sqref>F5</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;

  it("a sparkline goes with its job and still shows it", async () => {
    const t = await tracker({ after: sparkline("Tracker!A5:D5") }, {});
    await t.promote();
    const xml = await t.main();
    expect(xml).toContain("<xm:f>Tracker!A2:D2</xm:f>");
    expect(xml).toContain("<xm:sqref>F2</xm:sqref>");
  });

  it("a sparkline of another tab stays where it is and follows the job", async () => {
    const t = await tracker(
      {},
      { tabs: [{ name: "Stats", after: sparkline("Tracker!A5:D5") }] },
    );
    await t.promote();
    const xml = await t.part("xl/worksheets/sheet3.xml");
    expect(xml).toContain("<xm:f>Tracker!A2:D2</xm:f>");
    expect(xml).toContain("<xm:sqref>F5</xm:sqref>");
  });

  it("a pivot table over all jobs takes in a new one", async () => {
    const part = "xl/pivotCache/pivotCacheDefinition1.xml";
    const t = await tracker(
      {},
      {
        parts: {
          [part]: {
            xml: '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ref="A1:D5" sheet="Tracker"/></cacheSource></pivotCacheDefinition>',
          },
        },
      },
    );
    await t.promote();
    expect(await t.part(part.toLowerCase())).toContain('ref="A1:D5"');
    await t.add();
    expect(await t.part(part.toLowerCase())).toContain('ref="A1:D6"');
  });

  it("a shape and a control that show one cell follow its job", async () => {
    const t = await tracker(
      {},
      {
        parts: {
          "xl/drawings/d.xml": {
            xml: '<d:wsDr xmlns:d="d"><d:sp textlink="Tracker!$A$5"/><d:sp textlink=""/></d:wsDr>',
          },
          "xl/ctrlProps/c.xml": {
            xml: '<formControlPr objectType="CheckBox" fmlaLink="Tracker!$D$5"/>',
          },
        },
      },
    );
    await t.promote();
    expect(await t.part("xl/drawings/d.xml")).toContain(
      '<d:sp textlink="Tracker!$A$2"/><d:sp textlink=""/>',
    );
    expect(await t.part("xl/ctrlprops/c.xml")).toContain(
      'fmlaLink="Tracker!$D$2"',
    );
  });

  it("a format of another tab that names one job follows it", async () => {
    const t = await tracker(
      {},
      {
        tabs: [
          {
            name: "Stats",
            rows: [["x"]],
            after:
              '<conditionalFormatting sqref="A1:A3"><cfRule type="expression" priority="1"><formula>A1=Tracker!$A$5</formula></cfRule></conditionalFormatting>',
          },
        ],
      },
    );
    await t.promote();
    expect(await t.part("xl/worksheets/sheet3.xml")).toContain(
      "<formula>A1=Tracker!$A$2</formula>",
    );
  });
});

describe("content that can't follow the jobs is refused", () => {
  const rel = (kind: string) => ({
    rels: [{ id: "r1", kind, target: "../x/y.xml" }],
  });
  it.each<[string, Tab, Partial<WorkbookSpec>]>([
    [
      "a formula that fills several job rows",
      { formulas: { F2: ARRAY("F2:F5") } },
      {},
    ],
    [
      "a what-if data table",
      { formulas: { F2: '<f t="dataTable" ref="F2:F5" r1="A1"/>' } },
      {},
    ],
    ["what-if scenarios", { after: "<scenarios/>" }, {}],
    ["controls or embedded objects on the job rows", rel("oleObject"), {}],
    ["an XML map", rel("tableSingleCells"), {}],
    [
      "a table that holds only some of the job rows",
      rel("table"),
      { parts: { "xl/x/y.xml": { xml: '<table ref="A3:D5"/>' } } },
    ],
    [
      "sparklines that show only some of the job rows",
      {
        after:
          '<extLst><ext xmlns:x="x" xmlns:xm="xm"><x:sparklineGroup><xm:f>Tracker!D2:D4</xm:f><xm:sqref>F9</xm:sqref></x:sparklineGroup></ext></extLst>',
      },
      {},
    ],
    [
      "a link to only some of the job rows",
      {
        after:
          '<hyperlinks><hyperlink ref="A9" location="Tracker!A2:A3"/></hyperlinks>',
      },
      {},
    ],
    [
      "a shape linked to only some of the job rows",
      {},
      {
        parts: {
          "xl/drawings/d.xml": {
            xml: '<d:wsDr xmlns:d="d"><d:sp textlink="Tracker!$A$2:$A$3"/></d:wsDr>',
          },
        },
      },
    ],
    [
      "a formula that uses only some of the job rows",
      {},
      {
        tabs: [
          {
            name: "Stats",
            rows: [["=SUM(Tracker!$D3:INDEX(Tracker!D:D,9))|1"]],
          },
        ],
      },
    ],
  ])("%s", async (what, tab, spec) => {
    const t = await tracker(tab, spec);
    await expect(t.load()).rejects.toMatchObject({
      code: "FileProblem",
      message: `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
    });
  });
});
