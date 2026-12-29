import { describe, expect, it } from "vitest";
import { MAIN_NS, makeXlsx, REL_NS, simpleXlsx } from "@@/test/helpers/xlsx";
import { Workbook } from "./workbook";
import { serializeXml } from "./xml";
import { readZip } from "./zip";

const rows = '<row r="1"><c r="A1" t="s"><v>0</v></c></row>';
const book = () =>
  simpleXlsx({
    sheets: [
      { title: "Tracker", rowsXml: rows },
      { title: "Notes & <more>", rowsXml: "" },
    ],
    strings: ["Company"],
  });

/** Each entry's compressed bytes, as they lie in the archive. */
function packed(zip: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const size = view.getUint32(at + 18, true);
    const length = view.getUint16(at + 26, true);
    const data = at + 30 + length + view.getUint16(at + 28, true);
    const name = zip.subarray(at + 30, at + 30 + length);
    out.set(
      new TextDecoder().decode(name),
      zip.subarray(data, data + size).join(),
    );
    at = data + size;
  }
  return out;
}

const ole = (name: string) =>
  new Uint8Array([
    ...[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
    ...new Array(100).fill(0),
    ...[...name].flatMap((c) => [c.charCodeAt(0), 0]),
  ]);

describe("open", () => {
  it("lists the worksheets in tab order without chart sheets", async () => {
    const tab = (name: string, id: number) =>
      `<sheet name="${name}" sheetId="${id}" q:id="rId${id}"/>`;
    const bytes = await simpleXlsx({
      sheets: [
        { title: "B", rowsXml: "" },
        { title: "A", rowsXml: "" },
      ],
      extra: {
        "xl/chartsheets/sheet1.xml": "<chartsheet/>",
        "xl/workbook.xml": `<workbook xmlns="${MAIN_NS}" xmlns:q="${REL_NS}"><sheets>${tab("Chart", 3)}${tab("A", 2)}${tab("B", 1)}</sheets></workbook>`,
      },
    });
    const opened = await Workbook.open(bytes);
    expect(opened.sheets.map((s) => s.title)).toEqual(["A", "B"]);
    expect(opened.path).toBe("xl/workbook.xml");
    expect(opened.parts.changed).toBe(false);
  });

  it.each([
    ["password", ole("EncryptedPackage")],
    ["unreadable", ole("Workbook")],
    ["unreadable", new TextEncoder().encode("Company,Title\n")],
    ["unreadable", new Uint8Array()],
  ])("calls it %s", async (kind, bytes) => {
    await expect(Workbook.open(bytes)).rejects.toMatchObject({
      code: "FileProblem",
      problem: { kind },
    });
  });

  it("calls another kind of package, and a damaged one, unreadable", async () => {
    const rels = (kind: string, target: string) =>
      `<Relationships><Relationship Id="rId1" Type="${REL_NS}/${kind}" Target="${target}"/></Relationships>`;
    const word = await makeXlsx({
      "[Content_Types].xml": "<Types/>",
      "_rels/.rels": rels("officeDocument", "word/document.xml"),
      "word/document.xml": "<document/>",
    });
    const noSheet = await simpleXlsx({
      sheets: [],
      extra: {
        "xl/_rels/workbook.xml.rels": rels("worksheet", "gone.xml"),
        "xl/workbook.xml": `<workbook xmlns:r="${REL_NS}"><sheets><sheet name="A" r:id="rId1"/></sheets></workbook>`,
      },
    });
    const cut = (await book()).slice(0, 200);
    for (const bytes of [word, noSheet, cut])
      await expect(Workbook.open(bytes)).rejects.toMatchObject({
        problem: { kind: "unreadable" },
      });
  });
});

describe("save", () => {
  it("changes only the workbook when nothing was asked", async () => {
    const bytes = await book();
    const before = packed(bytes);
    const after = packed(await (await Workbook.open(bytes)).save());
    expect([...after.keys()]).toEqual([...before.keys()]);
    const differing = [...after].filter(([n, data]) => before.get(n) !== data);
    expect(differing.map(([n]) => n)).toEqual(["xl/workbook.xml"]);
  });

  it("drops calcChain and marks the workbook to be calculated", async () => {
    const bytes = await simpleXlsx({
      sheets: [{ title: "A", rowsXml: "" }],
      extra: {
        "xl/calcChain.xml": "<calcChain/>",
        "xl/workbook.xml": `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets><definedNames/><calcPr calcId="1"/><extLst/></workbook>`,
      },
    });
    const saved = await (await Workbook.open(bytes)).save();
    const names = readZip(saved).map((e) => e.name);
    expect(names).not.toContain("xl/calcChain.xml");
    const out = await Workbook.open(saved);
    for (const path of ["[Content_Types].xml", "xl/_rels/workbook.xml.rels"])
      expect(serializeXml(out.parts.xml(path))).not.toContain("calcChain");
    expect(serializeXml(out.parts.xml(out.path))).toContain(
      '<calcPr calcId="1" fullCalcOnLoad="1"/><extLst/>',
    );
    // Saved again, there is nothing left to change.
    await out.save();
    expect(out.parts.changed).toBe(false);
  });

  it("keeps colour rules on a fixed range and reads dates as styled numbers", async () => {
    const rule =
      '<conditionalFormatting sqref="A2:D1000"><cfRule type="expression" dxfId="0" priority="1"><formula>$A2="x"</formula></cfRule></conditionalFormatting>';
    const bytes = await simpleXlsx({
      sheets: [
        {
          title: "A",
          rowsXml: '<row r="2"><c r="A2" s="1"><v>46000</v></c></row>',
          tail: rule,
        },
      ],
      stylesXml: `<styleSheet xmlns="${MAIN_NS}"><cellXfs><xf/><xf numFmtId="14"/></cellXfs></styleSheet>`,
    });
    const opened = await Workbook.open(bytes);
    opened.sheets[0]?.set(2, 1, "y");
    const [sheet] = (await Workbook.open(await opened.save())).sheets;
    expect(sheet?.values()[1]).toEqual([46000, "y"]);
    expect(sheet?.formatOf(2, 0)).toBe("mm-dd-yy");
    if (!sheet) throw new Error("No sheet.");
    const root = sheet.peek();
    expect(serializeXml({ before: "", root, after: "" })).toContain(rule);
  });
});

describe("blank and addSheet", () => {
  it("makes a workbook that opens once it has a sheet", async () => {
    const blank = Workbook.blank();
    expect(blank.sheets).toEqual([]);
    blank.addSheet("Tracker").set(1, 0, "Company");
    blank.addSheet("Settings").set(1, 0, "Key");
    const out = await Workbook.open(await blank.save());
    expect(out.sheets.map((s) => [s.title, s.values()])).toEqual([
      ["Tracker", [["Company"]]],
      ["Settings", [["Key"]]],
    ]);
  });

  it("adds a sheet at the end of a file, beside the ones it has", async () => {
    const opened = await Workbook.open(await book());
    opened.addSheet("Statuses").set(2, 0, "Applied");
    const out = await Workbook.open(await opened.save());
    expect(out.sheets.map((s) => s.title)).toEqual([
      "Tracker",
      "Notes & <more>",
      "Statuses",
    ]);
    expect(out.sheets[2]?.values()).toEqual([[], ["Applied"]]);
    expect(serializeXml(out.parts.xml(out.path))).toContain('sheetId="3"');
  });

  it("refuses a name that would not open", async () => {
    const opened = await Workbook.open(await book());
    expect(() => opened.addSheet("tracker")).toThrow("can't keep safely");
    for (const title of ["", "a/b", "x".repeat(32)])
      expect(() => opened.addSheet(title)).toThrow(RangeError);
    expect(opened.parts.changed).toBe(false);
  });
});
