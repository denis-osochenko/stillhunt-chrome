import { describe, expect, it } from "vitest";
import { makeBook, type BookSpec } from "../fakes/excel/make-book";
import { makeZip } from "../fakes/excel/zip";
import { checkXlsx, unzip } from "./check-xlsx";

const SPEC: BookSpec = {
  sheets: [
    { name: "One", rows: [["a", 1], [{ f: "B1*2", v: 2 }]] },
    { name: "Two" },
  ],
};

/** The good book with one text replaced in one part. */
function broken(part: string, from: string | RegExp, to: string): Uint8Array {
  const parts = [...unzip(makeBook(SPEC))].map(([name, data]) => {
    const text = data.toString("utf8");
    const next = name === part ? text.replace(from, to) : text;
    if (name === part && next === text) throw new Error("nothing replaced");
    return { name, data: next };
  });
  return makeZip(parts);
}

const SHEET = "xl/worksheets/sheet1.xml";
const RULE = (p: number, f = "TRUE", dxf = "") =>
  `<conditionalFormatting sqref="A1"><cfRule type="expression" priority="${p}"${dxf}><formula>${f}</formula></cfRule></conditionalFormatting>`;
const VALID = (...refs: string[]) =>
  `<dataValidations count="${refs.length}">${refs.map((r) => `<dataValidation sqref="${r}"/>`).join("")}</dataValidations>`;
const END = "</worksheet>";

describe("checkXlsx", () => {
  it.each([
    ["Excel", {}],
    ["prefixed, absolute", { prefix: true, absolute: true }],
    ["inline, no references", { inline: true, noRefs: true }],
  ])("finds nothing in a good book: %s", (_, extra) => {
    expect(checkXlsx(makeBook({ ...SPEC, ...extra }))).toEqual([]);
  });

  it("finds a shared formula whose text is gone", () => {
    const at = (attrs: string) =>
      broken(SHEET, /<f>[^<]*<\/f>/, `<f t="shared" ${attrs}</f>`);
    expect(checkXlsx(at(`ref="A2" si="0">B1*2`))).toEqual([]);
    expect(checkXlsx(at(`si="0">`))).toEqual([
      expect.stringContaining("shared formula 0 without its text"),
    ]);
  });

  it("finds a broken archive", () => {
    expect(checkXlsx(new Uint8Array(40))).toEqual([
      "Error: zip: no end record",
    ]);
    const bad = makeZip([{ name: "a", data: "x", crc: 5 }]);
    expect(checkXlsx(bad)[0]).toContain("checksum");
  });

  it.each([
    ["XML that is not well-formed", SHEET, "</sheetData>", "", "xml"],
    [
      "a prefix without a declaration",
      SHEET,
      END,
      `<extLst><ext q:a="1"/></extLst>${END}`,
      "not declared",
    ],
    [
      "a missing target",
      "xl/_rels/workbook.xml.rels",
      "sheet2.xml",
      "sheet9.xml",
      "no target",
    ],
    [
      "a missing content type",
      "[Content_Types].xml",
      /<Default Extension="xml"[^>]*>(.*?)<Override PartName="\/xl\/styles.xml"[^>]*>/,
      "$1",
      "no content type for xl/styles.xml",
    ],
    ["a style out of range", SHEET, `r="B1"`, `r="B1" s="99"`, "style 99"],
    [
      "a rule style out of range",
      SHEET,
      END,
      RULE(1, "TRUE", ` dxfId="3"`) + END,
      "dxf 3",
    ],
    [
      "blocks out of order",
      SHEET,
      END,
      VALID("A1") + RULE(1) + END,
      "out of order",
    ],
    [
      "overlapping validations",
      SHEET,
      END,
      VALID("A1:A9", "C1 A5") + END,
      "overlapping",
    ],
    [
      "a long text in a formula",
      SHEET,
      "B1*2",
      `"${"x".repeat(256)}"`,
      "a text of 256",
    ],
    [
      "a long formula",
      SHEET,
      END,
      RULE(1, "1+".repeat(4100) + "1") + END,
      "a formula of",
    ],
    ["a tab name twice", "xl/workbook.xml", "Two", "ONE", "tab one twice"],
    [
      "a sheetId twice",
      "xl/workbook.xml",
      'sheetId="2"',
      'sheetId="1"',
      "sheetId 1 twice",
    ],
    ["a priority twice", SHEET, END, RULE(1) + RULE(1) + END, "priority 1"],
    ["cells out of order", SHEET, `r="A1"`, `r="C1"`, "order"],
    ["a string out of range", SHEET, "<v>0</v>", "<v>7</v>", "shared string"],
  ])("finds %s", (_, part, from, to, message) => {
    expect(checkXlsx(broken(part, from, to)).join("\n")).toContain(message);
  });
});

describe("unzip", () => {
  it.each([
    ["in front of the data", false],
    ["behind the data", true],
  ])("finds a wrong checksum %s", (_, descriptor) => {
    const zip = Buffer.from(makeZip([{ name: "a", data: "text", descriptor }]));
    expect([...unzip(zip).keys()]).toEqual(["a"]);
    const at = descriptor ? zip.indexOf(Buffer.from("PK\u0007\u0008")) + 4 : 14;
    zip.writeUInt32LE(1, at);
    expect(() => unzip(zip)).toThrow("two different sizes of a");
  });
});
