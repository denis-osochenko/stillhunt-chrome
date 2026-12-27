import { describe, expect, it } from "vitest";
import {
  workbookBytes,
  workbookPackage,
  type BookSpec,
  type RichCell,
} from "@@/test/fakes/excel/workbook";
import { isOurFormula } from "@/tracker/formulas";
import type { Cell } from "@/tracker/parse";
import * as ops from "../ops/table-ops";
import { Workbook } from "./workbook";
import { Package } from "./xlsx/package";
import { readZip } from "./xlsx/zip";
import { Book } from "./xlsx/book";
import type { XmlElement } from "./xlsx/xml";

const HEADER = ["Company", "Title", "Status", "Updated on", "Score", "Link"];
type Row = (Cell | RichCell)[];
const job = (
  company: string,
  status: string,
  day: number,
  ...more: Row
): Row => [company, "Dev", status, day, ...more];

/** In order, except that Globex (row 4) belongs first. */
const JOBS: Row[] = [
  job("Acme", "Applied", 46002),
  job("Initech", "Applied", 46001),
  job("Globex", "Saved", 46000),
];

const spec = (
  rows: Row[] = JOBS,
  more: Partial<BookSpec["sheets"][0]> = {},
): BookSpec => ({
  sheets: [{ title: "Tracker", rows: [HEADER, ...rows], ...more }],
});
const open = async (s: BookSpec): Promise<Workbook> =>
  Workbook.open(await workbookBytes(s));
const saved = async (w: Workbook): Promise<Workbook> =>
  Workbook.open(await w.bytes());
const parts = async (w: Workbook): Promise<Package> =>
  Package.open(await w.bytes());
const companies = (w: Workbook): Cell[] =>
  w.doc.tables.main.slice(1).map((r) => r[0] ?? null);
const all = (pkg: Package, part: string, name: string): XmlElement[] =>
  [...pkg.root(part).deep()].filter((e) => e.name === name);
const SHEET1 = "xl/worksheets/sheet1.xml";

const add = (w: Workbook, company: string, updatedOn = "2026-01-01"): void =>
  w.addJob(
    ops.insertRow(
      w.doc,
      { company, title: "Dev", status: "Saved", updatedOn },
      "2026-01-01",
    ).doc,
  );

describe("Workbook.open", () => {
  const failure = async (bytes: Uint8Array): Promise<unknown> =>
    Workbook.open(bytes).then(
      () => null,
      (e: { code?: string }) => e.code,
    );

  it("tells a password from a damaged file", async () => {
    const cfb = [0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3];
    const name = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);
    expect(await failure(Uint8Array.from([...cfb, ...name, 0]))).toBe(
      "FilePassword",
    );
    expect(await failure(Uint8Array.from(cfb))).toBe("FileUnreadable");
    expect(await failure(new Uint8Array())).toBe("FileUnreadable");
    expect(await failure(new TextEncoder().encode("a,b\n1,2"))).toBe(
      "FileUnreadable",
    );
    const good = await workbookBytes(spec());
    expect(await failure(good.slice(0, good.length / 2))).toBe(
      "FileUnreadable",
    );
  });

  it("refuses content that no change could keep right, whatever the order of the rows", async () => {
    const f = { v: 1, f: "SUM(Tracker!E2:E3)" };
    const bytes = await workbookBytes({
      sheets: [...spec().sheets, { title: "Sum", rows: [[f]] }],
    });
    expect(await failure(bytes)).toBe("FileUnsupported");
  });
});

describe("Workbook.tidy", () => {
  it("sorts, adds the missing tabs, colours and dropdowns, and is then done", async () => {
    const w = await open(spec());
    w.tidy();
    expect(companies(w)).toEqual(["Globex", "Acme", "Initech"]);
    const pkg = await parts(w);
    expect(new Book(pkg).tabs.map((t) => t.title)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    expect(
      all(pkg, SHEET1, "formula").filter((f) => isOurFormula(f.text)),
    ).toHaveLength(4);
    expect(
      all(pkg, SHEET1, "dataValidation").map((e) => [
        e.attr("sqref"),
        e.first("formula1")?.text,
      ]),
    ).toEqual([["C2:C1048576", "Statuses!$A$2:$A$1000"]]);
    const again = await saved(w);
    expect(again.doc.tables).toEqual(w.doc.tables);
    again.tidy();
    expect(again.edited).toBe(false);
  });

  it("follows a colour changed in the Categories tab", async () => {
    const w = await open(spec());
    w.tidy();
    const pkg = await parts(w);
    const book = new Book(pkg);
    const tab = book.sideTab("Categories") as Book["main"];
    const applied = book.grid(tab).cell(4, 2) ?? book.grid(tab).ensure(4, 2);
    applied.set("s", book.styles.withFill(0, "#123456"));
    pkg.edit(tab.part);
    const next = await Workbook.open(await pkg.bytes());
    next.tidy();
    const out = new Book(await parts(next));
    const fills = all(out.pkg, SHEET1, "cfRule").map((r) =>
      out.styles.ruleFill(Number(r.attr("dxfId"))),
    );
    expect(fills).toEqual([
      "#B6D7A8",
      "#FFF2CC",
      "#123456",
      "#D9EAD3",
      "#E8EAED",
    ]);
  });

  it("puts our colours after the user's own rules and leaves those as they are", async () => {
    const own =
      '<conditionalFormatting sqref="E2:E99"><cfRule type="cellIs" dxfId="0" priority="7" operator="greaterThan"><formula>5</formula></cfRule></conditionalFormatting>';
    const w = await open(spec(JOBS, { after: own }));
    w.tidy();
    const pkg = await parts(w);
    expect(pkg.text(SHEET1)).toContain(own);
    expect(all(pkg, SHEET1, "cfRule").map((r) => r.attr("priority"))).toEqual([
      "7",
      "8",
      "9",
      "10",
      "11",
    ]);
  });

  it("keeps a check the user put on Status, and does not bring back a dropdown they took off", async () => {
    const own =
      '<dataValidations count="1"><dataValidation type="list" sqref="C2:C50"><formula1>"Yes,No"</formula1></dataValidation></dataValidations>';
    const w = await open(spec(JOBS, { after: own }));
    w.tidy(true);
    expect((await parts(w)).text(SHEET1)).toContain(own);

    const plain = await open(spec());
    plain.tidy();
    const pkg = await parts(plain);
    const sheet = pkg.edit(SHEET1);
    sheet.remove(sheet.first("dataValidations") as XmlElement);
    const next = await Workbook.open(await pkg.bytes());
    next.tidy();
    expect(next.edited).toBe(false);
    next.tidy(true);
    expect(next.edited).toBe(true);
  });

  it("points a dropdown that slipped back at the first label, also one Excel keeps apart", async () => {
    const ext =
      '<extLst><ext><x14:dataValidations count="1"><x14:dataValidation type="list"><x14:formula1><xm:f>Statuses!$A$3:$A$1001</xm:f></x14:formula1><xm:sqref>C2:C1048576</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>';
    const w = await open(spec(JOBS, { after: ext }));
    w.tidy();
    expect(all(await parts(w), SHEET1, "f").map((f) => f.text)).toEqual([
      "Statuses!$A$2:$A$1000",
    ]);
    w.statusDropdown(false);
    expect((await parts(w)).text(SHEET1)).not.toContain("extLst");
  });

  it("reads a tab without a Status column and leaves its look alone", async () => {
    const w = await open({
      sheets: [
        {
          title: "Tracker",
          rows: [
            ["Company", "Title"],
            ["b", "x"],
          ],
        },
      ],
    });
    w.tidy();
    const pkg = await parts(w);
    expect(all(pkg, SHEET1, "cfRule")).toEqual([]);
    expect(new Book(pkg).tabs).toHaveLength(4);
  });
});

describe("Workbook.addJob", () => {
  it("writes below the last job, sorts it in, and lets lists grow", async () => {
    const w = await open({
      ...spec([
        job("Globex", "Saved", 46000, { v: 3, f: "LEN(A2)" }),
        job("Acme", "Applied", 46002, { v: 4, f: "LEN(A3)" }),
        ["", "", "", "", { f: "LEN(A4)" }],
      ]),
      workbook:
        '<definedNames><definedName name="Jobs">Tracker!$A$2:$A$3</definedName></definedNames>',
    });
    add(w, "Umbrella");
    expect(companies(w)).toEqual(["Umbrella", "Globex", "Acme"]);
    const pkg = await parts(w);
    expect(all(pkg, SHEET1, "f").map((f) => f.text)).toEqual([
      "LEN(A2)", // was prepared for the next job
      "LEN(A3)",
      "LEN(A4)",
    ]);
    expect(pkg.text("xl/workbook.xml")).toContain("Tracker!$A$2:$A$4");
    expect(pkg.text("xl/workbook.xml")).toContain('fullCalcOnLoad="1"');
  });

  it("does not write into a row a comment sits on", async () => {
    const w = await open({
      sheets: [
        {
          ...(spec().sheets[0] as BookSpec["sheets"][0]),
          rows: [HEADER, job("Globex", "Saved", 46000)],
          rels: { c: ["comments", "../comments1.xml"] },
        },
      ],
      parts: {
        "xl/comments1.xml": [
          "x",
          '<comments><commentList><comment ref="B3"/></commentList></comments>',
        ],
      },
    });
    add(w, "Umbrella", "2025-01-01");
    expect(companies(w)).toEqual(["Globex", "Umbrella"]);
    expect(
      all(await parts(w), "xl/comments1.xml", "comment")[0]?.attr("ref"),
    ).toBe("B4");
  });

  it("gives the new cells the look the last jobs share", async () => {
    const styles =
      '<fills><fill><patternFill patternType="none"/></fill></fills><cellXfs><xf/><xf fontId="1"/><xf fontId="2"/></cellXfs>';
    const w = await open({
      ...spec([
        [{ v: "a", s: 1 }, { v: "x", s: 1 }, "Saved"],
        [{ v: "b", s: 1 }, { v: "x", s: 2 }, "Saved"],
      ]),
      styles,
    });
    add(w, "Umbrella");
    const book = new Book(await parts(w));
    const style = (col: number) => book.grid(book.main).cell(2, col)?.attr("s");
    expect(style(1)).toBe("1");
    expect(style(2)).toBeUndefined();
    expect(book.styles.numberFormat(Number(style(4)))).toBe("yyyy-mm-dd");
  });

  it("starts an empty list", async () => {
    const w = await open(spec([]));
    add(w, "Umbrella");
    expect(companies(w)).toEqual(["Umbrella"]);
    expect(ops.parseDocument(w.doc).rows[0]?.updatedOn).toBe("2026-01-01");
  });
});

describe("Workbook.writeCells", () => {
  const edit = (value: string, columnIndex: number, isDate = false) => ({
    rowIndex: 1,
    columnIndex,
    value,
    isDate,
  });
  const linked = (): Promise<Workbook> =>
    open(
      spec([job("Acme", "Applied", 46002, 5, "https://a.example/1")], {
        after:
          '<hyperlinks><hyperlink ref="F2" r:id="l" display="https://a.example/1"/></hyperlinks>',
        rels: { l: ["hyperlink", "https://a.example/1"] },
      }),
    );
  const links = (pkg: Package) =>
    pkg
      .relationships(SHEET1)
      .filter((r) => r.type === "hyperlink")
      .map((r) => r.target);

  it("a link follows the address in its cell", async () => {
    const w = await linked();
    w.writeCells([edit("https://b.example/2", 5)]);
    const pkg = await parts(w);
    expect(links(pkg)).toEqual(["https://b.example/2"]);
    expect(all(pkg, SHEET1, "hyperlink")[0]?.attr("display")).toBe(
      "https://b.example/2",
    );
  });

  it("a link with a part after # goes to the new address whole", async () => {
    const w = await open(
      spec([job("Acme", "Applied", 46002, 5, "https://a.example/j#app")], {
        after:
          '<hyperlinks><hyperlink ref="F2" r:id="l" location="app"/></hyperlinks>',
        rels: { l: ["hyperlink", "https://a.example/j"] },
      }),
    );
    w.writeCells([edit("https://b.example/2", 5)]);
    const pkg = await parts(w);
    expect(links(pkg)).toEqual(["https://b.example/2"]);
    expect(all(pkg, SHEET1, "hyperlink")[0]?.attr("location")).toBeUndefined();
  });

  it("a link goes when its address does", async () => {
    const w = await linked();
    w.writeCells([edit("", 5)]);
    const pkg = await parts(w);
    expect(links(pkg)).toEqual([]);
    expect(pkg.text(SHEET1)).not.toContain("hyperlink");
  });

  it("dates follow the workbook's date system, both ways", async () => {
    const w = await open({
      ...spec([job("Acme", "Applied", 44540)]),
      workbookPr: '<workbookPr date1904="1"/>',
    });
    const day = (b: Workbook) => ops.parseDocument(b.doc).rows[0]?.updatedOn;
    expect(day(w)).toBe("2025-12-11");
    w.writeCells([edit("2026-12-22", 3, true)]);
    expect(day(await saved(w))).toBe("2026-12-22");
    expect((await parts(w)).text(SHEET1)).toContain("<v>44916</v>");
  });

  it("refuses a text no cell can hold", async () => {
    const w = await open(spec());
    expect(() => w.writeCells([edit("x".repeat(32_768), 1)])).toThrow(
      expect.objectContaining({ code: "SchemaInvalid" }),
    );
  });
});

describe("a workbook with much of the user's own", () => {
  const rich = (): BookSpec => ({
    sheets: [
      {
        title: "Budget",
        rows: [[{ v: 2, f: 'COUNTIF(Tracker!C2:C100,"Applied")' }]],
        rels: { d: ["drawing", "../drawings/d1.xml"] },
        after: '<drawing r:id="d"/>',
      },
      {
        ...(spec().sheets[0] as BookSpec["sheets"][0]),
        rels: { c: ["comments", "../comments1.xml"] },
      },
    ],
    parts: {
      "xl/comments1.xml": [
        "x",
        '<comments><commentList><comment ref="A4"><text><t>call back</t></text></comment></commentList></comments>',
      ],
      "xl/drawings/d1.xml": ["x", "<d:wsDr><!-- as it was --></d:wsDr>"],
      "xl/charts/c1.xml": [
        "x",
        "<c:chart><c:f>Tracker!$C$2:$C$4</c:f></c:chart>",
      ],
      "docProps/custom.xml": ["x", "<Properties a='1'   b='2'/>"],
    },
  });

  it("keeps every part a change does not concern, byte for byte", async () => {
    const before = await workbookBytes(rich());
    const w = await Workbook.open(before);
    w.sort();
    const after = await w.bytes();
    const data = (bytes: Uint8Array) =>
      new Map(readZip(bytes).map((e) => [e.name, e.data]));
    const [old, now] = [data(before), data(after)];
    const changed = [...old].filter(
      ([name, bytes]) => String(now.get(name)) !== String(bytes),
    );
    expect([...now.keys()]).toEqual([...old.keys()]);
    expect(changed.map(([name]) => name).sort()).toEqual([
      "xl/comments1.xml",
      "xl/workbook.xml", // marked to calculate
      "xl/worksheets/sheet2.xml",
    ]);
    const pkg = await Package.open(after);
    expect(all(pkg, "xl/comments1.xml", "comment")[0]?.attr("ref")).toBe("A2");
  });

  it("drops the list of formulas to calculate once they have moved", async () => {
    const w = await open({
      ...spec(JOBS.map((r, i) => [...r, { v: 1, f: `LEN(A${i + 2})` }])),
      parts: {
        "xl/calcChain.xml": ["x", '<calcChain><c r="E2"/></calcChain>'],
      },
      rels: { c: ["calcChain", "calcChain.xml"] },
    });
    w.sort();
    const pkg = await parts(w);
    expect(pkg.has("xl/calcChain.xml")).toBe(false);
    expect(pkg.text("[Content_Types].xml")).not.toContain("calcChain");
    expect(pkg.text("xl/_rels/workbook.xml.rels")).not.toContain("calcChain");
  });

  it("shows what cells show: formulas by their result, numbers in their format", async () => {
    const w = await Workbook.open(
      await workbookPackage({
        ...spec([
          job("Acme", "Applied", 46002, { v: 0.5, s: 1 }, { v: "x", f: "A2" }),
          job("Beta", "Applied", 46002, true),
        ]),
        styles: '<cellXfs><xf numFmtId="0"/><xf numFmtId="9"/></cellXfs>',
      }).bytes(),
    );
    expect([...(w.doc.typed ?? [])]).toEqual([
      ["1:4", "50%"],
      ["2:4", "TRUE"],
    ]);
    expect([...(w.doc.formulas ?? [])]).toEqual(["1:5"]);
  });
});
