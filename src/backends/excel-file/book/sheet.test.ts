import { describe, expect, it } from "vitest";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { Package } from "../container/package";
import {
  XmlError,
  attr,
  parseXml,
  serializeXml,
  type XmlElement,
} from "../container/xml";
import { RowMap } from "../refs/row-map";
import { readSharedStrings } from "./cells";
import { Sheet, insertInOrder, SHEET_ORDER } from "./sheet";

const PART = "xl/worksheets/sheet1.xml";
const NS =
  'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

/** A package whose only worksheet is `xml`; `extra` adds or replaces parts. */
async function packageWith(
  xml: string,
  extra: Record<string, string> = {},
): Promise<Package> {
  const parts = workbookParts({ sheets: [{ title: "Tracker" }] });
  parts[PART] = xml;
  return Package.open(await zipOf({ ...parts, ...extra }));
}

async function sheetWith(
  xml: string,
  shared: string[] = [],
  extra?: Record<string, string>,
) {
  const pkg = await packageWith(xml, extra);
  return { pkg, sheet: new Sheet(pkg, PART, "Tracker", shared) };
}

function markup(el: XmlElement): string {
  return serializeXml({ before: "", root: el, after: "" });
}

function sheetData(sheet: Sheet): string {
  const data = sheet.child("sheetData");
  return data ? markup(data) : "";
}

describe("Sheet.table", () => {
  it("returns rows from the first to the last with a value, each ending at its last value", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData>` +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="C1"><v>3</v></c></row>' +
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2" t="inlineStr"><is><t></t></is></c></row>' +
        '<row r="3"/>' +
        '<row r="4"><c r="A4" t="b"><v>1</v></c></row>' +
        '<row r="6"><c r="B6" t="s"><v>0</v></c></row>' +
        '<row r="7"><c r="A7"/></row>' +
        "</sheetData></worksheet>",
      ["shared"],
    );
    expect(sheet.table()).toEqual([
      ["Name", null, 3],
      [1],
      [],
      [true],
      [],
      [null, "shared"],
    ]);
  });

  it("is empty for a sheet without rows", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData/></worksheet>`,
    );
    expect(sheet.table()).toEqual([]);
    const bare = await sheetWith(`${DECL}<worksheet ${NS}/>`);
    expect(bare.sheet.table()).toEqual([]);
  });

  it("reads 2000 rows of 12 columns", async () => {
    const rows = Array.from({ length: 2000 }, (_, r) =>
      Array.from({ length: 12 }, (_, c) => (c === 0 ? `r${r}` : r * 12 + c)),
    );
    const parts = workbookParts({ sheets: [{ title: "Tracker", rows }] });
    const pkg = await Package.open(await zipOf(parts));
    const shared = readSharedStrings(
      parseXml(pkg.text("xl/sharedStrings.xml")).root,
    );
    const sheet = new Sheet(pkg, PART, "Tracker", shared);
    const table = sheet.table();
    expect(table.length).toBe(2000);
    expect(table[1999]).toEqual(rows[1999]);
  });

  it("reads a cell whose row is not the one its reference names as a malformed file", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A2"><v>1</v></c></row></sheetData></worksheet>`,
    );
    expect(() => sheet.table()).toThrow(XmlError);
  });
});

describe("implied positions", () => {
  it("gives rows and cells without r the position they imply, without changing the part", async () => {
    const { pkg, sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData>` +
        "<row><c><v>1</v></c><c><v>2</v></c></row>" +
        '<row><c t="inlineStr"><is><t>x</t></is></c></row>' +
        "</sheetData></worksheet>",
    );
    expect(sheet.table()).toEqual([[1, 2], ["x"]]);
    expect(sheet.cell(1, 0)).toBeDefined();
    expect(sheet.cell(0, 1)).toBeDefined();
    expect(sheet.formulas().size).toBe(0);
    expect(pkg.changed).toBe(false);
  });

  it("does not mark the part changed when rows or cells are given an explicit r", async () => {
    const { pkg, sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData><row r="2"><c r="B2"><v>5</v></c></row></sheetData></worksheet>`,
    );
    expect(sheet.table()).toEqual([[], [null, 5]]);
    expect(pkg.changed).toBe(false);
  });

  it("saves an unchanged part as the same bytes, even after it was read", async () => {
    const xml = `${DECL}<worksheet ${NS}><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>`;
    const { pkg, sheet } = await sheetWith(xml);
    sheet.table();
    const saved = await partsOf(await pkg.save());
    expect(saved[PART]).toBe(xml);
  });
});

describe("Sheet.formulas and cell", () => {
  it("lists the formula cells, shared formulas included", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A1"><f>B1+1</f><v>2</v></c><c r="B1"><v>1</v></c></row>` +
        '<row r="2"><c r="A2"><f t="shared" si="0"/></c><c r="B2"><f t="shared" si="0"/></c></row></sheetData></worksheet>',
    );
    expect([...sheet.formulas()].sort()).toEqual(["0:0", "1:0", "1:1"]);
    expect(sheet.cell(0, 1)).toBeDefined();
    expect(sheet.cell(5, 5)).toBeUndefined();
  });
});

describe("Sheet.styleAt", () => {
  const xml =
    `${DECL}<worksheet ${NS}><cols><col min="2" max="3" style="4"/><col min="6" max="6" style="9" width="3"/></cols>` +
    '<sheetData><row r="1" s="6" customFormat="1"><c r="A1" s="2"><v>1</v></c><c r="D1"><v>2</v></c></row>' +
    '<row r="2" s="8"><c r="A2"><v>3</v></c></row></sheetData></worksheet>';

  it("reads the cell's own style, then the row's, then the column's, then 0", async () => {
    const { sheet } = await sheetWith(xml);
    expect(sheet.styleAt(0, 0)).toBe(2); // the cell
    expect(sheet.styleAt(0, 3)).toBe(0); // an existing cell without s is 0, as Excel reads it
    expect(sheet.styleAt(0, 1)).toBe(6); // no cell: the row style (customFormat)
    expect(sheet.styleAt(1, 1)).toBe(4); // row 2 has no customFormat: the column style
    expect(sheet.styleAt(1, 5)).toBe(9); // column F
    expect(sheet.styleAt(1, 9)).toBe(0); // nothing set
  });
});

describe("Sheet.set", () => {
  it("creates rows and cells in ascending order", async () => {
    const { pkg, sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="B1"><v>1</v></c></row></sheetData></worksheet>`,
    );
    sheet.set(2, 0, "z");
    sheet.set(0, 0, 9);
    sheet.set(0, 3, true);
    sheet.set(0, 2, "m");
    sheet.set(1, 1, 4);
    expect(sheetData(sheet)).toBe(
      '<sheetData><row r="1"><c r="A1"><v>9</v></c><c r="B1"><v>1</v></c><c r="C1" t="inlineStr"><is><t xml:space="preserve">m</t></is></c><c r="D1" t="b"><v>1</v></c></row>' +
        '<row r="2"><c r="B2"><v>4</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t xml:space="preserve">z</t></is></c></row></sheetData>',
    );
    expect(pkg.changed).toBe(true);
    expect(sheet.table()).toEqual([[9, 1, "m", true], [null, 4], ["z"]]);
  });

  it("gives a new cell the style it is given, else the style of its position", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><cols><col min="3" max="3" style="4"/></cols><sheetData><row r="1" s="6" customFormat="1"><c r="A1" s="2"/></row></sheetData></worksheet>`,
    );
    sheet.set(0, 1, 1); // row style
    sheet.set(0, 2, 1, 11); // given style
    sheet.set(1, 2, 1); // column style
    sheet.set(1, 0, 1); // no style anywhere: no s
    expect(sheetData(sheet)).toBe(
      '<sheetData><row r="1" s="6" customFormat="1"><c r="A1" s="2"/><c r="B1" s="6"><v>1</v></c><c r="C1" s="11"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><v>1</v></c><c r="C2" s="4"><v>1</v></c></row></sheetData>',
    );
  });

  it("keeps the style of an existing cell unless one is given", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A1" s="3"><v>1</v></c></row></sheetData></worksheet>`,
    );
    sheet.set(0, 0, 2);
    expect(markup(sheet.cell(0, 0) as XmlElement)).toBe(
      '<c r="A1" s="3"><v>2</v></c>',
    );
    sheet.set(0, 0, 3, 0);
    expect(markup(sheet.cell(0, 0) as XmlElement)).toBe(
      '<c r="A1"><v>3</v></c>',
    );
  });

  it("creates the sheet data when the sheet has none", async () => {
    const { sheet } = await sheetWith(
      `${DECL}<worksheet ${NS}><dimension ref="A1"/></worksheet>`,
    );
    sheet.set(0, 0, "a");
    expect(sheetData(sheet)).toBe(
      '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t xml:space="preserve">a</t></is></c></row></sheetData>',
    );
    expect(sheet.table()).toEqual([["a"]]);
  });

  it("uses the prefix of the sheet for the elements it creates", async () => {
    const xml = `${DECL}<x:worksheet xmlns:x="urn:ws"><x:sheetData><x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
    const { sheet } = await sheetWith(xml);
    sheet.set(1, 0, "b");
    sheet.set(0, 3, 2);
    expect(sheet.table()).toEqual([[1, null, null, 2], ["b"]]);
    expect(sheetData(sheet)).toBe(
      '<x:sheetData><x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c><x:c r="D1"><x:v>2</x:v></x:c></x:row>' +
        '<x:row r="2"><x:c r="A2" t="inlineStr"><x:is><x:t xml:space="preserve">b</x:t></x:is></x:c></x:row></x:sheetData>',
    );
  });

  it("drops the hyperlink of the cell when its target was the old text", async () => {
    const xml =
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>https://example.com/</t></is></c><c r="B1" t="inlineStr"><is><t>keep</t></is></c></row></sheetData>` +
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/><hyperlink ref="B1" r:id="rId2"/></hyperlinks></worksheet>';
    const rels =
      `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="urn:link" Target="https://example.com" TargetMode="External"/>' +
      '<Relationship Id="rId2" Type="urn:link" Target="https://other.example" TargetMode="External"/></Relationships>';
    const { pkg, sheet } = await sheetWith(xml, [], {
      "xl/worksheets/_rels/sheet1.xml.rels": rels,
    });
    sheet.set(0, 0, "Apply here");
    expect(sheet.child("hyperlinks")).toBeDefined();
    expect(pkg.rels(PART).map((r) => r.id)).toEqual(["rId2"]);
    expect(markup(sheet.child("hyperlinks") as XmlElement)).toBe(
      '<hyperlinks><hyperlink ref="B1" r:id="rId2"/></hyperlinks>',
    );
  });

  it("keeps a hyperlink when the text does not change, and removes an empty hyperlinks element", async () => {
    const xml =
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>site</t></is></c></row></sheetData>` +
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks></worksheet>';
    const rels =
      `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="urn:link" Target="site" TargetMode="External"/></Relationships>';
    const { sheet } = await sheetWith(xml, [], {
      "xl/worksheets/_rels/sheet1.xml.rels": rels,
    });
    sheet.set(0, 0, "site");
    expect(sheet.child("hyperlinks")).toBeDefined();
    sheet.set(0, 0, "renamed");
    expect(sheet.child("hyperlinks")).toBeUndefined();
  });
});

describe("Sheet hyperlinks by address", () => {
  /** A worksheet with one link on A1 and one on B1, and their relationships. */
  async function linked(
    hyperlinks: string,
    targets: [string, string] = [
      "https://acme.com/careers",
      "https://other.example",
    ],
    text = "open",
  ) {
    const xml =
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c>` +
      `<c r="B1" t="inlineStr"><is><t>${text}</t></is></c></row></sheetData>${hyperlinks}</worksheet>`;
    const rels =
      `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="urn:link" Target="${targets[0]}" TargetMode="External"/>` +
      `<Relationship Id="rId2" Type="urn:link" Target="${targets[1]}" TargetMode="External"/></Relationships>`;
    return sheetWith(xml, [], { "xl/worksheets/_rels/sheet1.xml.rels": rels });
  }

  it("drops a link whose address, target plus fragment, was the old text", async () => {
    const { sheet } = await linked(
      '<hyperlinks><hyperlink ref="A1" r:id="rId1" location="jobs/1"/></hyperlinks>',
      ["https://acme.com/careers", "https://other.example"],
      "https://acme.com/careers#jobs/1",
    );
    sheet.set(0, 0, "https://other.com/9");
    expect(sheet.child("hyperlinks")).toBeUndefined();
  });

  it("compares a target with its escapes decoded", async () => {
    const { sheet } = await linked(
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks>',
      ["https://acme.com/a%20b/", "https://other.example"],
      "https://acme.com/a b",
    );
    sheet.set(0, 0, "https://other.com/9");
    expect(sheet.child("hyperlinks")).toBeUndefined();
  });

  it("keeps a link whose address is not the old text", async () => {
    const { sheet } = await linked(
      '<hyperlinks><hyperlink ref="A1" r:id="rId1" location="jobs/1"/></hyperlinks>',
      ["https://acme.com/careers", "https://other.example"],
      "https://acme.com/careers",
    );
    sheet.set(0, 0, "https://other.com/9");
    expect(sheet.child("hyperlinks")).toBeDefined();
  });

  it("drops the external link of a Link cell whatever its target, when the text changes", async () => {
    const { sheet } = await linked(
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks>',
    );
    sheet.set(0, 0, "https://other.com/9", undefined, true);
    expect(sheet.child("hyperlinks")).toBeUndefined();
  });

  it("keeps the link of a Link cell whose text does not change", async () => {
    const { sheet } = await linked(
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks>',
    );
    sheet.set(0, 0, "open", undefined, true);
    expect(sheet.child("hyperlinks")).toBeDefined();
  });

  it("keeps a link on another cell with the same display text", async () => {
    const { sheet, pkg } = await linked(
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/><hyperlink ref="B1" r:id="rId2"/></hyperlinks>',
    );
    sheet.set(0, 0, "https://other.com/9", undefined, true);
    expect(markup(sheet.child("hyperlinks") as XmlElement)).toBe(
      '<hyperlinks><hyperlink ref="B1" r:id="rId2"/></hyperlinks>',
    );
    expect(pkg.rels(PART).map((r) => r.id)).toEqual(["rId2"]);
  });

  it("leaves a link over a range of cells alone", async () => {
    const { sheet } = await linked(
      '<hyperlinks><hyperlink ref="A1:A2" r:id="rId1"/></hyperlinks>',
    );
    sheet.set(0, 0, "https://other.com/9", undefined, true);
    expect(sheet.child("hyperlinks")).toBeDefined();
  });
});

describe("Sheet element placement", () => {
  const xml = `${DECL}<worksheet ${NS}><sheetPr/><sheetData/><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells><pageMargins/></worksheet>`;

  it("creates a child at its place in the schema order", async () => {
    const { sheet } = await sheetWith(xml);
    sheet.ensureChild("cols");
    sheet.ensureChild("conditionalFormatting");
    sheet.ensureChild("extLst");
    expect(
      sheet.root.children
        .filter((n): n is XmlElement => typeof n !== "string")
        .map((e) => e.name),
    ).toEqual([
      "sheetPr",
      "cols",
      "sheetData",
      "mergeCells",
      "conditionalFormatting",
      "pageMargins",
      "extLst",
    ]);
  });

  it("returns an existing child without adding one", async () => {
    const { sheet } = await sheetWith(xml);
    expect(sheet.ensureChild("sheetData")).toBe(sheet.child("sheetData"));
    expect(sheet.child("cols")).toBeUndefined();
  });

  it("inserts after children of the same rank, and before later ones", async () => {
    const { sheet } = await sheetWith(xml);
    const second = sheet.el("mergeCells", { count: "1" }, [
      sheet.el("mergeCell", { ref: "C1:D1" }),
    ]);
    sheet.insertChild(second);
    const names = sheet.root.children
      .filter((n): n is XmlElement => typeof n !== "string")
      .map((e) => e.name);
    expect(names).toEqual([
      "sheetPr",
      "sheetData",
      "mergeCells",
      "mergeCells",
      "pageMargins",
    ]);
    expect(sheet.root.children.indexOf(second)).toBe(
      sheet.root.children.indexOf(sheet.child("mergeCells") as XmlElement) + 1,
    );
  });

  it("drops a child", async () => {
    const { sheet } = await sheetWith(xml);
    sheet.dropChild(sheet.child("mergeCells") as XmlElement);
    expect(sheet.child("mergeCells")).toBeUndefined();
  });

  it("knows the schema order of the worksheet", () => {
    expect(SHEET_ORDER.indexOf("sheetData")).toBeLessThan(
      SHEET_ORDER.indexOf("hyperlinks"),
    );
    const root = parseXml("<worksheet><pageMargins/></worksheet>").root;
    insertInOrder(root, SHEET_ORDER, parseXml("<sheetData/>").root);
    expect(
      root.children.map((n) => (typeof n === "string" ? n : n.name)),
    ).toEqual(["sheetData", "pageMargins"]);
  });
});

describe("Sheet.moveRows", () => {
  const xml =
    `${DECL}<worksheet ${NS}><dimension ref="A1:B4"/><sheetData>` +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>head</t></is></c></row>' +
    '<row r="2" ht="30" customHeight="1"><c r="A2"><v>1</v></c><c r="B2" s="3"><f>A2</f><v>1</v></c></row>' +
    '<row r="3"><c r="A3"><v>2</v></c></row>' +
    "</sheetData></worksheet>";

  it("swaps two job rows, keeping each row's attributes and cell columns", async () => {
    const { pkg, sheet } = await sheetWith(xml);
    sheet.moveRows(new RowMap(3, false, [1, 0]));
    expect(sheetData(sheet)).toBe(
      '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>head</t></is></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c></row>' +
        '<row r="3" ht="30" customHeight="1"><c r="A3"><v>1</v></c><c r="B3" s="3"><f>A2</f><v>1</v></c></row></sheetData>',
    );
    expect(sheet.formulas()).toEqual(new Set(["2:1"]));
    expect(pkg.changed).toBe(true);
  });

  it("leaves the part alone for an identity map", async () => {
    const { pkg, sheet } = await sheetWith(xml);
    sheet.moveRows(new RowMap(3));
    expect(pkg.changed).toBe(false);
    expect(sheet.table()[2]).toEqual([2]);
  });

  it("moves the rows down for an inserted row and fits the dimension to the cells", async () => {
    const { sheet } = await sheetWith(xml);
    sheet.moveRows(new RowMap(3, true));
    expect(sheet.table()).toEqual([["head"], [], [1, 1], [2]]);
    expect(attr(sheet.child("dimension") as XmlElement, "ref")).toBe("A1:B4");
  });
});
