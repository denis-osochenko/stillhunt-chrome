/** References whose first row is not simply "the job on that row": links to the web, OFFSET, rules, views, other tabs. */
import { describe, expect, it } from "vitest";
import { JOBS, refTo, setup } from "@@/test/helpers/excel-tracker";
import { LocalFile } from "./local-file";
import { inspectFile } from "./provider";
import { Zip } from "./zip";
import { readXlsx, type BookSpec, type SheetSpec } from "@@/test/helpers/xlsx";

const CHART =
  "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const TABLE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml";

const f = (ref: string, formula: string, attrs = ""): string =>
  `<c r="${ref}"><f${attrs}>${formula}</f><v>1</v></c>`;
const names = (text: string, name = "N"): Partial<BookSpec> => ({
  names: `<definedName name="${name}">${text}</definedName>`,
});
const HOOLI = { company: "Hooli", title: "Dev", status: "Saved" };

type Setup = Parameters<typeof setup>;
type Read = Awaited<ReturnType<typeof readXlsx>>["part"];

/** A new job lands on row 2 `times` times; all others go down. */
async function afterInsert(times: number, ...args: Setup): Promise<Read> {
  const { disk, backend } = await setup(...args);
  await backend.load();
  for (let i = 0; i < times; i++) {
    const ref = await backend.insertRow({ ...HOOLI, title: `Dev ${i}` });
    expect(ref.rowNumber).toBe(2);
  }
  return (await readXlsx(disk.bytes)).part;
}

/** Initech goes from row 4 to row 2. */
async function afterMove(...args: Setup): Promise<Read> {
  const { disk, backend } = await setup(...args);
  await backend.load();
  await backend.setStatus(refTo("Initech", "Analyst"), "Offer", ["Rejected"]);
  return (await readXlsx(disk.bytes)).part;
}

const SHEET = "xl/worksheets/sheet1.xml";
const OTHER = "xl/worksheets/sheet5.xml";
const BOOK = "xl/workbook.xml";
const other = (tab: Partial<SheetSpec>): Setup[2] => ({
  tabs: [{ name: "Stats", ...tab }],
});

describe("links", () => {
  it("never touches the part of a web address after the #", async () => {
    const link = (ref: string): string =>
      `<hyperlinks><hyperlink ref="${ref}" r:id="rId1" location="/job/JR12345"/></hyperlinks>`;
    const rels: SheetSpec["rels"] = [
      ["hyperlink", "https://careers.acme.com/"],
    ];
    const part = await afterInsert(
      1,
      { tail: link("A2"), rels },
      {},
      other({ rows: [["Tracker"]], cells: {}, tail: link("A3"), rels }),
    );
    expect(await part(SHEET)).toContain(
      '<hyperlink ref="A3" r:id="rId1" location="/job/JR12345"/>',
    );
    expect(await part(OTHER)).toContain(link("A3"));
  });

  it("follows the job when a link into the workbook is kept as a relation", async () => {
    const tab: Partial<SheetSpec> = {
      tail: '<hyperlinks><hyperlink ref="H1" r:id="rId1"/></hyperlinks>',
    };
    const at = (n: number): string => `xl/worksheets/_rels/sheet${n}.xml.rels`;
    const part = await afterMove(
      { ...tab, rels: [["hyperlink", "#A4"]] },
      {},
      other({
        ...tab,
        rels: [
          ["hyperlink", "#Tracker!A4"],
          ["hyperlink", "#Stats!A4"],
          ["hyperlink", "https://example.com/#A4"],
        ],
      }),
    );
    expect(await part(at(1))).toContain('Target="#A2"');
    const targets = [...(await part(at(5))).matchAll(/Target="([^"]*)"/g)];
    expect(targets.map((m) => m[1])).toEqual([
      "#Tracker!A2",
      "#Stats!A4",
      "https://example.com/#A4",
    ]);
  });

  it("reads and writes an encoded tab name in such a link", async () => {
    const part = await afterMove(
      {
        name: "My jobs 100%",
        tail: '<hyperlinks><hyperlink ref="H1" r:id="rId1"/><hyperlink ref="H1" r:id="rId2"/></hyperlinks>',
        rels: [
          ["hyperlink", "#'My%20jobs%20100%25'!A4"],
          ["hyperlink", "#'My jobs 100%'!A4"],
        ],
      },
      {},
    );
    const rels = await part("xl/worksheets/_rels/sheet1.xml.rels");
    expect(rels).toContain(`Target="#'My%20jobs%20100%25'!A2"`);
    expect(rels).toContain(`Target="#'My jobs 100%'!A2"`);
  });
});

describe("tab names", () => {
  it("writes out shared formulas that name a tab with & in its name", async () => {
    const part = await afterMove(
      { name: "Jobs & leads" },
      {},
      other({
        cells: {
          A2: f(
            "A2",
            "'Jobs &amp; leads'!A2",
            ' t="shared" ref="A2:A4" si="0"',
          ),
          A3: '<c r="A3"><f t="shared" si="0"/><v>1</v></c>',
          A4: '<c r="A4"><f t="shared" si="0"/><v>1</v></c>',
        },
      }),
    );
    const xml = await part(OTHER);
    for (const [cell, row] of Object.entries({ A2: 3, A3: 4, A4: 2 }))
      expect(xml).toContain(`<c r="${cell}"><f>'Jobs &amp; leads'!A${row}</f>`);
  });

  it("finds a tab name written with character references", async () => {
    const part = await afterMove(
      { name: "Übersicht" },
      {
        parts: {
          "xl/charts/chart1.xml": {
            type: CHART,
            xml: "<c:chartSpace xmlns:c=\"c\"><c:f>'&#220;bersicht'!$A$4</c:f></c:chartSpace>",
          },
        },
      },
    );
    expect(await part("xl/charts/chart1.xml")).toContain(
      "<c:f>'Übersicht'!$A$2</c:f>",
    );
  });
});

describe("OFFSET", () => {
  it("keeps counting from the first row of the list, and a cell's own row goes with it", async () => {
    const part = await afterInsert(
      1,
      {
        cells: {
          G2: f("G2", "SUM(offset( $D$2,0,0,9))"),
          G3: f("G3", "OFFSET(G3,-1,0)+1"),
        },
      },
      names("OFFSET(Tracker!$D$2,0,0,COUNT(Tracker!$D:$D),1)"),
      other({
        cells: { A1: f("A1", "OFFSET(Tracker!D1,1,0)+OFFSET(Tracker!D2,2,0)") },
      }),
    );
    expect(await part(BOOK)).toContain(
      ">OFFSET(Tracker!$D$2,0,0,COUNT(Tracker!$D:$D),1)<",
    );
    const xml = await part(SHEET);
    expect(xml).toContain('<c r="G3"><f>SUM(offset( $D$2,0,0,9))</f>');
    expect(xml).toContain('<c r="G4"><f>OFFSET(G4,-1,0)+1</f>');
    expect(await part(OTHER)).toContain(
      "<f>OFFSET(Tracker!D1,1,0)+OFFSET(Tracker!D2,2,0)</f>",
    );
  });

  it("is refused when it counts from one of the later jobs", async () => {
    const { backend } = await setup({}, names("OFFSET(Tracker!$D$3,0,0,2)"));
    await expect(
      (async () => {
        await backend.load();
        await backend.insertRow(HOOLI);
      })(),
    ).rejects.toMatchObject({
      code: "FileUnsupported",
      message: expect.stringContaining("OFFSET from one of the jobs"),
    });
  });
});

describe("rules", () => {
  it("of one row follow the jobs they name; none ever points above row 1", async () => {
    const part = await afterMove({
      tail: [
        '<conditionalFormatting sqref="A4:F4"><cfRule type="expression" dxfId="0" priority="7"><formula>$A4=$A2</formula></cfRule></conditionalFormatting>',
        '<conditionalFormatting sqref="E3:E4"><cfRule type="expression" dxfId="0" priority="8"><formula>E3=E2</formula></cfRule></conditionalFormatting>',
        '<dataValidations count="1"><dataValidation type="custom" sqref="F4"><formula1>F4&lt;&gt;F2</formula1></dataValidation></dataValidations>',
      ].join(""),
    });
    const xml = await part(SHEET);
    expect(xml).toContain("<formula>$A2=$A3</formula>");
    expect(xml).toContain(
      '<dataValidation type="custom" sqref="F2"><formula1>F2&lt;&gt;F3</formula1>',
    );
    // "Like the row above", now on rows 2 and 4: still the row above.
    expect(xml).toMatch(/sqref="E2 E4"><cfRule[^>]*><formula>E2=E1</);
    expect(xml).not.toMatch(/[A-Z]\$?0\b/);
  });

  it("wrap around the sheet's edge as Excel does", async () => {
    const part = await afterMove({
      tail: '<conditionalFormatting sqref="E3:E4"><cfRule type="expression" dxfId="0" priority="8"><formula>E3=E1</formula></cfRule></conditionalFormatting>',
    });
    expect(await part(SHEET)).toContain("<formula>E2=E1048576</formula>");
  });

  it("on another tab that follow the jobs row by row are refused in the extension list too", async () => {
    const list = (formula: string): string =>
      `<extLst><ext xmlns:x14="x" xmlns:xm="m"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression"><xm:f>${formula}</xm:f></x14:cfRule><xm:sqref>A2:A4</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings><x14:sparklineGroups><x14:sparklineGroup><xm:f>Tracker!D4:E4</xm:f><x14:sparklines><x14:sparkline><xm:f>Tracker!D4:E4</xm:f><xm:sqref>G4</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;
    await expect(
      afterMove({}, {}, other({ tail: list('Tracker!$C2="Applied"') })),
    ).rejects.toMatchObject({ code: "FileUnsupported" });
    const part = await afterMove(
      {},
      {},
      other({ tail: list("Tracker!$C$4=1") }),
    );
    const xml = await part(OTHER);
    expect(xml).toContain("<xm:f>Tracker!$C$2=1</xm:f>");
    expect(xml.match(/<xm:f>Tracker!D2:E2<\/xm:f>/g)).toHaveLength(2);
  });
});

describe("tables and views", () => {
  it("the sort area of a table grows by one row for each job", async () => {
    const part = await afterInsert(
      2,
      { rels: [["table", "../tables/table1.xml"]] },
      {
        parts: {
          "xl/tables/table1.xml": {
            type: TABLE,
            xml: '<table id="1" name="Jobs" ref="A1:F4"><autoFilter ref="A1:F4"/><sortState ref="A2:F4"><sortCondition ref="E2:E4"/></sortState></table>',
          },
        },
      },
    );
    expect(await part("xl/tables/table1.xml")).toContain(
      'ref="A1:F6"><autoFilter ref="A1:F6"/><sortState ref="A2:F6"><sortCondition ref="E2:E6"/></sortState>',
    );
  });

  it("the column formula of a table on another tab follows the job it names", async () => {
    const part = await afterMove(
      {},
      {
        parts: {
          "xl/tables/table9.xml": {
            type: TABLE,
            xml: '<table id="9" name="T" ref="A1:B2"><tableColumns><tableColumn><calculatedColumnFormula>Tracker!$A$4&amp;$B$4&amp;Tracker!A4</calculatedColumnFormula></tableColumn></tableColumns></table>',
          },
        },
      },
      other({ rels: [["table", "../tables/table9.xml"]] }),
    );
    expect(await part("xl/tables/table9.xml")).toContain(
      ">Tracker!$A$2&amp;$B$4&amp;Tracker!A4<",
    );
  });

  it("a saved filter view over a part of the list is kept and grows", async () => {
    const rows = [...JOBS, ["Umbrella", "Clerk", "Rejected", 46320, 46320, ""]];
    const part = await afterInsert(
      1,
      {
        rows,
        tail: '<customSheetViews><customSheetView guid="{1}"><autoFilter ref="A1:F4"/></customSheetView></customSheetViews>',
      },
      names("Tracker!$A$1:$F$4", "Z_1.wvu.FilterData"),
    );
    expect(await part(BOOK)).toContain(">Tracker!$A$1:$F$5<");
    expect(await part(SHEET)).toContain(
      '<customSheetView guid="{1}"><autoFilter ref="A1:F5"/>',
    );
  });
});

describe("a reference over several tabs", () => {
  const tabs = (formula: string): Setup => [
    {},
    {},
    {
      tabs: [
        { name: "Zz" },
        { name: "Yy" },
        { name: "Stats", cells: { A1: f("A1", formula) } },
      ],
    },
  ];
  /** Puts the tracker tab between Statuses and Categories. */
  async function between(formula: string) {
    const made = await setup(...tabs(formula));
    const zip = Zip.read(made.disk.bytes);
    const xml = new TextDecoder().decode(await zip.bytes(BOOK));
    const [main, next] = [...xml.matchAll(/<sheet [^>]*\/>/g)].map((m) => m[0]);
    await zip.set(
      BOOK,
      new TextEncoder().encode(xml.replace(`${main}${next}`, `${next}${main}`)),
    );
    made.disk.replace(zip.toBytes());
    return made;
  }

  it.each([
    "SUM(Statuses:Categories!D4)",
    "SUM('Categories:Statuses'!$D$2:$D$4)",
    "1+SUM(statuses:zz!D4)",
  ])("%s is refused: it holds the tracker tab without naming it", async (x) => {
    const { disk } = await between(x);
    await expect(
      inspectFile(new LocalFile(disk.handle, "read")),
    ).rejects.toMatchObject({
      code: "FileUnsupported",
      message: expect.stringContaining("a formula over several tabs"),
    });
  });

  it("is refused in a named range too", async () => {
    const { disk } = await setup({}, names("SUM(Tracker:Settings!$D$4)"));
    await expect(
      inspectFile(new LocalFile(disk.handle, "read")),
    ).rejects.toMatchObject({ code: "FileUnsupported" });
  });

  it.each([
    "SUM(Zz:Yy!D4)",
    "SUM(Statuses:Categories!D1)",
    "SUM(Statuses:Categories!D:D)",
    "SUM(Statuses:Gone!D4)",
  ])("%s is kept: no job's row is in it", async (x) => {
    const { disk, backend } = await between(x);
    await backend.load();
    await backend.insertRow(HOOLI);
    const { part } = await readXlsx(disk.bytes);
    expect(await part("xl/worksheets/sheet7.xml")).toContain(`<f>${x}</f>`);
  });
});
