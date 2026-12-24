import { describe, expect, it } from "vitest";
import { SEED_LABELS } from "@/tracker/labels";
import {
  backendFor,
  HEADER,
  JOBS,
  refTo,
  setup,
  sideTabs,
  STYLES,
  TODAY,
} from "@@/test/helpers/excel-tracker";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { buildXlsx, esc, readXlsx } from "@@/test/helpers/xlsx";
import { Zip } from "./zip";

const SHEET1 = "xl/worksheets/sheet1.xml";
const companies = (t: { main: unknown[][] }): unknown[] =>
  t.main.slice(1).map((r) => r[0]);

describe("a read", () => {
  it("adds colours once and then leaves the file alone", async () => {
    const { disk, backend } = await setup();
    await backend.load();
    expect(disk.writes).toBe(1);
    const { rules, part } = await readXlsx(disk.bytes);
    expect(rules).toEqual({ ours: 4, user: [] });
    expect(await part("xl/worksheets/sheet4.xml")).toContain(
      "Formatting version",
    );
    const after = disk.bytes;
    await backend.load();
    await backend.ensureFormatting();
    await backend.ensureSchema(); // adds the two columns the file lacks
    expect(disk.writes).toBe(2);
    await backend.load();
    await backend.load();
    expect(disk.writes).toBe(2);
    expect(disk.bytes).not.toBe(after);
  });

  it("sorts the rows and adds missing tabs, in one save", async () => {
    const [header, a, b, c] = JOBS;
    const disk = new FakeDisk(
      await buildXlsx({
        sheets: [
          { name: "Notes to self", rows: [["mine"]] },
          { name: "tracker", rows: [header, c, b, a] as never },
        ],
      }),
    );
    const backend = backendFor(disk);
    const { schema, rows } = await backend.load();
    expect(disk.writes).toBe(1);
    expect(rows.map((r) => r.company)).toEqual(["Globex", "Acme", "Initech"]);
    expect(schema.labels).toHaveLength(SEED_LABELS.length);
    const { file, tables } = await readXlsx(disk.bytes);
    expect(file.book.sheets.map((s) => s.name)).toEqual([
      "Notes to self",
      "tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    expect(companies(tables)).toEqual(["Globex", "Acme", "Initech"]);
    expect(tables.categories[1]).toEqual([
      "Offer",
      "#B6D7A8",
      expect.any(String),
    ]);
    await backend.load();
    expect(disk.writes).toBe(1);
  });

  it("repaints when a category's fill was changed in Excel", async () => {
    const { disk, backend } = await setup();
    await backend.load();
    const { file } = await readXlsx(disk.bytes);
    const categories = await file.side("categories");
    categories?.restyle(2, 1, (s) => file.styles.withFill(s, "#123456"));
    disk.replace(await file.save());
    const { schema } = await backend.load();
    expect(schema.categories[0]?.color).toBe("#123456");
    expect(disk.writes).toBe(2);
    const { part } = await readXlsx(disk.bytes);
    expect(await part("xl/styles.xml")).toContain('bgColor rgb="FF123456"');
    await backend.load();
    expect(disk.writes).toBe(2);
  });

  it("puts our rules back when they were deleted or cut short, and keeps the user's", async () => {
    const mine =
      '<conditionalFormatting sqref="F2:F9"><cfRule type="containsText" dxfId="0" priority="1" operator="containsText" text="!"><formula>NOT(ISERROR(SEARCH("!",F2)))</formula></cfRule></conditionalFormatting>';
    const { disk, backend } = await setup(
      { tail: mine },
      { dxfs: "<dxf><font><b/></font></dxf>" },
    );
    await backend.load();
    const first = (await readXlsx(disk.bytes)).part;
    expect(await first(SHEET1)).toContain(mine);
    const cut = (await first(SHEET1)).replaceAll("A1:F1048576", "A1:F3");
    const zip = Zip.read(disk.bytes);
    await zip.set(SHEET1, new TextEncoder().encode(cut));
    disk.replace(zip.toBytes());
    await backend.load();
    const { rules, part } = await readXlsx(disk.bytes);
    expect(rules.ours).toBe(4);
    expect(await part(SHEET1)).toContain(mine);
    expect(await part(SHEET1)).not.toContain("A1:F3");
  });

  it("follows the labels in the Status dropdown, also where Excel keeps it in the extension list", async () => {
    const x14 =
      '<extLst><ext xmlns:x14="x"><x14:dataValidations count="1" xmlns:xm="m"><x14:dataValidation type="list" allowBlank="1"><x14:formula1><xm:f>Statuses!$A$2:$A$5</xm:f></x14:formula1><xm:sqref>C2:C1000</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>';
    const { disk, backend } = await setup({ tail: x14 });
    await backend.load();
    let xml = await (await readXlsx(disk.bytes)).part(SHEET1);
    expect(xml).toContain("<xm:f>Statuses!$A$2:$A$17</xm:f>");
    expect(xml).not.toContain("<dataValidations");
    await backend.addLabels([{ label: "Phone call", category: "In progress" }]);
    xml = await (await readXlsx(disk.bytes)).part(SHEET1);
    expect(xml).toContain("<xm:f>Statuses!$A$2:$A$18</xm:f>");
    expect(xml).toContain("phone call");
    await backend.setStatusMode("history");
    expect(await (await readXlsx(disk.bytes)).part(SHEET1)).not.toMatch(
      /dataValidation|extLst/,
    );
  });

  it("switching to history takes the dropdown off Status only, not off other columns with the same list", async () => {
    const list = (sqref: string): string =>
      `<dataValidations count="1"><dataValidation type="list" sqref="${sqref}"><formula1>Statuses!$A$2:$A$17</formula1></dataValidation></dataValidations>`;
    const x14 = (sqref: string): string =>
      `<extLst><ext xmlns:x14="x"><x14:dataValidations count="1" xmlns:xm="m"><x14:dataValidation type="list"><x14:formula1><xm:f>Statuses!$A$2:$A$17</xm:f></x14:formula1><xm:sqref>${sqref}</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>`;
    for (const [before, after] of [
      [list("C2:C100 H2:H100"), list("H2:H100")],
      [list("B2:D100"), list("B2:B100 D2:D100")],
      [x14("C2:C100 H2:H100"), x14("H2:H100")],
    ] as const) {
      const { disk, backend } = await setup({ tail: before });
      await backend.load();
      await backend.setStatusMode("history");
      expect(await (await readXlsx(disk.bytes)).part(SHEET1)).toContain(after);
    }
  });

  it("gives a file without styles a plain style 0 before it adds its own", async () => {
    const zip = Zip.read(
      await buildXlsx({ sheets: [{ name: "Tracker", rows: JOBS }] }),
    );
    const cut = async (part: string, what: RegExp): Promise<void> => {
      const xml = new TextDecoder().decode(await zip.bytes(part));
      expect(xml).toMatch(what);
      await zip.set(part, new TextEncoder().encode(xml.replace(what, "")));
    };
    zip.delete("xl/styles.xml");
    await cut(
      "xl/_rels/workbook.xml.rels",
      /<Relationship [^>]*styles.xml"\/>/,
    );
    await cut(
      "[Content_Types].xml",
      /<Override PartName="\/xl\/styles.xml"[^>]*>/,
    );
    const disk = new FakeDisk(zip.toBytes());
    await backendFor(disk).load();
    const { part } = await readXlsx(disk.bytes);
    const styles = await part("xl/styles.xml");
    expect(styles).toMatch(
      /<cellXfs count="\d+"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"\/><xf /,
    );
    expect(styles).toMatch(
      /<fills count="\d+"><fill><patternFill patternType="none"\/><\/fill><fill><patternFill patternType="gray125"\/>/,
    );
    expect(styles).toMatch(/<fonts count="2"><font><sz/);
    expect(await part("xl/worksheets/sheet2.xml")).toMatch(
      /r="A1"[^>]* s="[1-9]/,
    );
  });

  it("leaves a dropdown of the user's, and one the user removed", async () => {
    const own =
      '<dataValidations count="1"><dataValidation type="list" showErrorMessage="1" sqref="C2:C50"><formula1>"Yes,No"</formula1></dataValidation></dataValidations>';
    const user = await setup({ tail: own });
    await user.backend.load();
    await user.backend.setStatusMode("history");
    await user.backend.setStatusMode("single");
    expect(await (await readXlsx(user.disk.bytes)).part(SHEET1)).toContain(own);

    const { disk, backend } = await setup();
    await backend.load();
    const xml = await (await readXlsx(disk.bytes)).part(SHEET1);
    expect(xml).toContain(
      'sqref="C2:C1048576"><formula1>Statuses!$A$2:$A$17</formula1>',
    );
    const zip = Zip.read(disk.bytes);
    await zip.set(
      SHEET1,
      new TextEncoder().encode(
        xml.replace(/<dataValidations.*<\/dataValidations>/, ""),
      ),
    );
    disk.replace(zip.toBytes());
    await backend.load();
    expect(await (await readXlsx(disk.bytes)).part(SHEET1)).not.toContain(
      "dataValidations",
    );
  });

  it("does not write a file that is not a tracker any more", async () => {
    const disk = new FakeDisk(
      await buildXlsx({
        sheets: [{ name: "Tracker", rows: [["Foo"], ["x"]] }],
      }),
    );
    await expect(backendFor(disk).load()).rejects.toMatchObject({
      code: "SchemaInvalid",
    });
    expect(disk.writes).toBe(0);
  });

  it("shows numbers and dates of the user's columns as the file does", async () => {
    const rows = JOBS.map((r, i) => [
      ...r,
      i === 0 ? "Pay" : 90000,
      i === 0 ? "Next" : 46380,
      i === 0 ? "Remote" : true,
    ]);
    const { backend } = await setup(
      { rows, styles: { G2: 6, H2: 1 } },
      { xfs: STYLES.xfs + '<xf numFmtId="3" applyNumberFormat="1"/>' },
    );
    const { rows: read } = await backend.load();
    expect(read[0]).toMatchObject({
      extra: { Pay: "90,000", Next: "2026-12-24", Remote: "TRUE" },
      typed: ["Pay", "Next", "Remote"],
    });
  });

  it("reads and writes dates in a workbook that counts from 1904", async () => {
    const rows = JOBS.map((r) =>
      r.map((v) => (typeof v === "number" ? v - 1462 : v)),
    );
    const styles = Object.fromEntries(
      [2, 3, 4].flatMap((r) => [
        [`D${r}`, 1],
        [`E${r}`, 1],
      ]),
    );
    const { disk, backend } = await setup(
      { rows, styles },
      { workbookPr: '<workbookPr date1904="1"/>' },
    );
    expect((await backend.load()).rows[0]?.addedOn).toBe("2026-11-24");
    await backend.setStatus(refTo("Acme", "Engineer"), "Offer", ["Applied"]);
    expect((await backend.load()).rows[0]?.updatedOn).toBe(TODAY);
    expect(await (await readXlsx(disk.bytes)).part(SHEET1)).toContain(
      `<v>${46380 - 1462}</v>`,
    );
  });
});

describe("a save", () => {
  it("copies the parts it does not change byte for byte", async () => {
    const { disk, backend } = await setup(
      {},
      {
        parts: {
          "xl/media/image1.png": { type: "image/png", xml: "not really\0" },
          "customXml/item1.xml": { type: null, xml: "<mine  a='1' ></mine>" },
        },
      },
      { tabs: [{ name: "Diary", rows: [["Dear diary", 5, true]] }] },
    );
    const before = Zip.read(disk.bytes);
    await backend.load();
    await backend.updateCells(
      refTo("Acme", "Engineer"),
      { Notes: "new" },
      { Notes: "a" },
    );
    const after = Zip.read(disk.bytes);
    for (const part of [
      "xl/media/image1.png",
      "customXml/item1.xml",
      "xl/worksheets/sheet5.xml",
      "xl/sharedStrings.xml",
      "xl/worksheets/sheet3.xml",
    ])
      expect(await after.bytes(part), part).toEqual(await before.bytes(part));
    expect(new Set(after.names())).toEqual(new Set(before.names()));
  });

  it("starts over from the other program's version when the file changes under it", async () => {
    const { disk, backend } = await setup();
    await backend.load();
    const other = await readXlsx(disk.bytes);
    other.file.main.write(3, 5, "typed in Excel");
    const theirs = await other.file.save();
    disk.beforeSave = () => disk.replace(theirs);
    await backend.setStatus(refTo("Globex", "Designer"), "Applied", ["Saved"]);
    const { rows } = await backend.load();
    expect(rows.find((r) => r.company === "Acme")?.notes).toBe(
      "typed in Excel",
    );
    expect(rows.find((r) => r.company === "Globex")?.status).toEqual([
      "Applied",
    ]);
  });

  it("refuses a change that conflicts with the other program's", async () => {
    const { disk, backend } = await setup();
    await backend.load();
    const other = await readXlsx(disk.bytes);
    other.file.main.write(3, 2, "Offer");
    const theirs = await other.file.save();
    disk.beforeSave = () => disk.replace(theirs);
    await expect(
      backend.setStatus(refTo("Acme", "Engineer"), "Rejected", ["Applied"]),
    ).rejects.toMatchObject({ code: "Conflict", current: { Status: "Offer" } });
    expect(disk.bytes).toBe(theirs);
  });

  it("gives up when the file never stays still", async () => {
    const { disk, backend } = await setup();
    await backend.load();
    const { createWritable } = disk.handle;
    disk.handle.createWritable = () => {
      disk.beforeSave = () => disk.replace(disk.bytes);
      return createWritable();
    };
    await expect(
      backend.updateCells(refTo("Acme", "Engineer"), { Notes: "n" }, {}),
    ).rejects.toMatchObject({ code: "FileProblem" });
  });

  it("drops the calculation order and the link of a cell it rewrites", async () => {
    const rows = JOBS.map((r, i) => [...r, i === 0 ? "Link" : "https://old"]);
    const { disk, backend } = await setup(
      {
        rows,
        cells: {
          F3: '<c r="F3" t="str"><f t="shared" ref="F3:F4" si="0">A3</f><v>Acme</v></c>',
          F4: '<c r="F4" t="str"><f t="shared" si="0"/><v>Initech</v></c>',
        },
        tail: '<hyperlinks><hyperlink ref="G3" r:id="rId1"/></hyperlinks>',
        rels: [["hyperlink", "https://old"]],
      },
      {
        rels: [["calcChain", "calcChain.xml"]],
        parts: {
          "xl/calcChain.xml": {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml",
            xml: '<calcChain><c r="F3" i="1"/></calcChain>',
          },
        },
      },
    );
    await backend.load();
    await backend.updateCells(
      refTo("Acme", "Engineer"),
      { Link: "https://new" },
      { Link: "https://old" },
    );
    const { part, file } = await readXlsx(disk.bytes);
    expect(file.book.has("xl/calcChain.xml")).toBe(false);
    expect(await part("[Content_Types].xml")).not.toContain("calcChain");
    expect(await part("xl/_rels/workbook.xml.rels")).not.toContain("calcChain");
    expect(await part(SHEET1)).not.toContain("hyperlink");
    expect((await backend.load()).rows[1]).toMatchObject({
      link: "https://new",
      notes: "Acme",
      formulas: ["Notes"],
    });
  });

  it("does not write over a formula or a number of the user's", async () => {
    const { backend } = await setup({
      cells: { F3: '<c r="F3"><f>1+1</f><v>2</v></c>' },
      rows: JOBS.map((r, i) => [...r, i === 0 ? "Pay" : 5]),
    });
    await expect(
      backend.updateCells(refTo("Acme", "Engineer"), { Notes: "x" }, {}),
    ).rejects.toMatchObject({
      code: "FormulaCell",
      message: "This cell holds a formula in the file.",
    });
    await expect(
      backend.updateCells(refTo("Acme", "Engineer"), { Pay: "x" }, {}),
    ).rejects.toMatchObject({
      code: "TypedCell",
      message: "This cell holds a number or a date in the file. Edit it there.",
    });
  });

  it("a new job takes the row formats of the first one, and dates look like dates", async () => {
    const { disk, backend } = await setup({
      styles: { A2: 2, F2: 3 },
      rowAttrs: { 2: 's="4" customFormat="1"' },
    });
    await backend.load();
    await backend.insertRow({
      company: 'Um & "Co" <x> _x000D_',
      title: " lead\nspace\u0007",
      status: "Saved",
    });
    const { rows } = await backend.load();
    expect(rows[0]).toMatchObject({
      company: 'Um & "Co" <x> _x000D_',
      title: "lead\nspace\u0007",
      addedOn: TODAY,
      updatedOn: TODAY,
    });
    const { part, file } = await readXlsx(disk.bytes);
    const xml = await part(SHEET1);
    expect(xml).toMatch(/<row r="2" s="4" customFormat="1"><c r="A2" s="2"/);
    expect(xml).toMatch(/<c r="F2" s="3"\/>/);
    expect(xml).toContain(esc("_x005F_x000D_"));
    expect(file.styles.formatOf(Number(file.main.cell(2, 3)?.get("s")))).toBe(
      "yyyy-mm-dd",
    );
  });

  it("keeps every one of several changes made at the same time", async () => {
    const { backend } = await setup();
    // The service runs them one by one; here the check before the swap has to catch it.
    await backend.load();
    await backend.setStatus(refTo("Globex", "Designer"), "Applied", ["Saved"]);
    await backend.setStatus(refTo("Acme", "Engineer"), "Offer", ["Applied"]);
    await backend.updateCells(refTo("Initech", "Analyst"), { Notes: "z" }, {});
    const { rows } = await backend.load();
    expect(rows.map((r) => [r.company, r.status[0], r.notes])).toEqual([
      ["Acme", "Offer", "a"],
      ["Globex", "Applied", "g"],
      ["Initech", "Rejected", "z"],
    ]);
  });
});

describe("files from other programs", () => {
  /** Rewrites one part's text. */
  const edit = async (
    bytes: Uint8Array,
    part: string,
    fn: (xml: string) => string,
  ): Promise<Uint8Array> => {
    const zip = Zip.read(bytes);
    const xml = new TextDecoder().decode(await zip.bytes(part));
    await zip.set(part, new TextEncoder().encode(fn(xml)));
    return zip.toBytes();
  };

  it("reads cells without addresses, inline and rich text, errors and ISO dates", async () => {
    let bytes = await buildXlsx({
      sheets: [{ name: "Tracker", rows: [HEADER] }, ...sideTabs()],
      ...STYLES,
    });
    bytes = await edit(bytes, SHEET1, (xml) =>
      xml.replace(
        "</sheetData>",
        '<row><c t="inlineStr"><is><r><t>Ac</t></r><r><t>me</t></r><rPh><t>x</t></rPh></is></c><c t="str"><v>Engineer</v></c><c/><c t="d"><v>2026-12-01T00:00:00</v></c><c t="d"><v>2026-12-02</v></c><c t="e"><v>#N/A</v></c></row></sheetData>',
      ),
    );
    const disk = new FakeDisk(bytes);
    const { rows } = await backendFor(disk).load();
    expect(rows).toEqual([
      expect.objectContaining({
        company: "Acme",
        title: "Engineer",
        addedOn: "2026-12-01",
        updatedOn: "2026-12-02",
        notes: "#N/A",
      }),
    ]);
  });

  it("adds rows and rules in the file's own namespace prefix", async () => {
    let bytes = await buildXlsx({
      sheets: [{ name: "Tracker", rows: JOBS }, ...sideTabs()],
      ...STYLES,
    });
    bytes = await edit(bytes, SHEET1, (xml) =>
      xml.replace("xmlns=", "xmlns:x=").replace(/<(\/?)(?=\w)(?!\?)/g, "<$1x:"),
    );
    const disk = new FakeDisk(bytes);
    const backend = backendFor(disk);
    await backend.insertRow({ company: "Hooli", title: "Dev" });
    expect((await backend.load()).rows).toHaveLength(4);
    const xml = await (await readXlsx(disk.bytes)).part(SHEET1);
    expect(xml).toContain("<x:is><x:t ");
    expect(xml).toContain("<x:cfRule ");
    expect(xml).not.toMatch(/<(?!\/?x:|\?)/);
  });
});
