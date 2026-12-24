import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { ZipError, writeZip } from "./zip";
import {
  addSheet,
  appendRow,
  insertRow,
  reorderRows,
  setCellValue,
} from "./mutate";
import {
  cellEl,
  readXlsx,
  rowEl,
  sheetGrid,
  sheetHasFormulas,
  writeXlsx,
  XlsxError,
  type XlSheet,
  type Xlsx,
} from "./xlsx";

const enc = new TextEncoder();

const WORKBOOK_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/><sheet name="Notes &amp; Co" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="191029"/></workbook>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>`;

const TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>`;

const STRINGS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><t>Acme</t></si></sst>`;

const SHEET1_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>7</v></c></row><row r="2"><c r="A2" s="3"><v>42</v></c><c r="B2"><f>SUM(A2:A3)</f><v>5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="inlineStr"><is><t xml:space="preserve">kept &lt;me&gt;</t></is></c></row><row r="4"><c r="A4"><v>9</v></c></row></sheetData></worksheet>`;

const SHEET2_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`;

const MEDIA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

async function fixture(): Promise<Uint8Array> {
  return writeZip([
    { name: "[Content_Types].xml", bytes: enc.encode(TYPES_XML) },
    { name: "xl/workbook.xml", bytes: enc.encode(WORKBOOK_XML) },
    { name: "xl/_rels/workbook.xml.rels", bytes: enc.encode(RELS_XML) },
    { name: "xl/sharedStrings.xml", bytes: enc.encode(STRINGS_XML) },
    { name: "xl/worksheets/sheet1.xml", bytes: enc.encode(SHEET1_XML) },
    { name: "xl/worksheets/sheet2.xml", bytes: enc.encode(SHEET2_XML) },
    {
      name: "xl/calcChain.xml",
      bytes: enc.encode('<calcChain><c r="A2" i="1"/></calcChain>'),
    },
    { name: "xl/media/image1.png", bytes: MEDIA },
  ]);
}

async function load(): Promise<{ x: Xlsx; tracker: XlSheet; notes: XlSheet }> {
  const x = await readXlsx(await fixture());
  const tracker = must(x.sheets[0]);
  const notes = must(x.sheets[1]);
  return { x, tracker, notes };
}

describe("readXlsx", () => {
  it("lists the sheets with decoded titles and part paths", async () => {
    const { x } = await load();
    expect(x.sheets).toEqual([
      {
        title: "Tracker",
        sheetId: 1,
        rid: "rId1",
        path: "xl/worksheets/sheet1.xml",
      },
      {
        title: "Notes & Co",
        sheetId: 2,
        rid: "rId2",
        path: "xl/worksheets/sheet2.xml",
      },
    ]);
  });

  it("reads a grid with shared, inline, numeric and boolean cells", async () => {
    const { x, tracker } = await load();
    const { rows, formulas } = sheetGrid(x, tracker);
    expect(rows[0]).toEqual(["Acme", 7]);
    expect(rows[1]).toEqual([42, 5, true, "kept <me>"]);
    expect(rows[2]).toEqual([]); // the empty row 3 is a blank array
    expect(rows[3]).toEqual([9]);
    expect([...formulas]).toEqual(["1:1"]);
    expect(sheetHasFormulas(x, tracker)).toBe(true);
  });

  it("rejects a package without a workbook part", async () => {
    const bytes = await writeZip([
      { name: "hello.txt", bytes: enc.encode("hi") },
    ]);
    await expect(readXlsx(bytes)).rejects.toBeInstanceOf(XlsxError);
  });

  it("rejects bytes that are not a ZIP", async () => {
    await expect(
      readXlsx(enc.encode("not a zip at all")),
    ).rejects.toBeInstanceOf(ZipError);
  });

  it("fails on a sheet whose part is missing", async () => {
    const { x, notes } = await load();
    x.parts.delete(notes.path);
    x.docs.delete(notes.path);
    expect(() => sheetGrid(x, notes)).toThrow(XlsxError);
  });
});

describe("setCellValue", () => {
  it("writes strings, numbers and booleans that read back", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 2, 4, "new & text");
    setCellValue(x, tracker, 2, 5, 12.5);
    setCellValue(x, tracker, 2, 6, false);
    const { rows } = sheetGrid(x, tracker);
    expect(rows[1]?.[4]).toBe("new & text");
    expect(rows[1]?.[5]).toBe(12.5);
    expect(rows[1]?.[6]).toBe(false);
    const cell = must(cellEl(x, tracker, 2, 4));
    expect(
      cell.children.some((c) => c.kind === "element" && c.name === "is"),
    ).toBe(true);
  });

  it("blanks a cell but keeps its style attribute", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 2, 0, null);
    const cell = must(cellEl(x, tracker, 2, 0));
    expect(cell.attrs.some((a) => a.name === "s" && a.value === "3")).toBe(
      true,
    );
    expect(cell.children).toEqual([]);
    expect(sheetGrid(x, tracker).rows[1]?.[0]).toBe(null);
  });

  it("replaces a formula cell with the literal value", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 2, 1, 99);
    const cell = must(cellEl(x, tracker, 2, 1));
    expect(
      cell.children.some((c) => c.kind === "element" && c.name === "f"),
    ).toBe(false);
    expect(sheetGrid(x, tracker).formulas.size).toBe(0);
  });

  it("creates rows and cells that do not exist yet", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 6, 2, "far");
    expect(rowEl(x, tracker, 6)).not.toBeNull();
    expect(
      must(cellEl(x, tracker, 6, 2)).attrs.some(
        (a) => a.name === "r" && a.value === "C6",
      ),
    ).toBe(true);
  });
});

describe("row moves", () => {
  it("inserts a row and shifts the rows below with re-lettered cells", async () => {
    const { x, tracker } = await load();
    insertRow(x, tracker, 2);
    const { rows } = sheetGrid(x, tracker);
    expect(rows[1]).toEqual([]); // the new empty row
    expect(rows[2]).toEqual([42, 5, true, "kept <me>"]); // old row 2 shifted to 3
    expect(rows[3]).toEqual([]); // the gap stays a gap at 4
    expect(rows[4]).toEqual([9]); // old row 4 shifted to 5
    const cell = must(cellEl(x, tracker, 5, 0));
    expect(cell.attrs.some((a) => a.name === "r" && a.value === "A5")).toBe(
      true,
    );
  });

  it("appends a row after the last one", async () => {
    const { x, tracker } = await load();
    const at = appendRow(x, tracker);
    expect(at).toBe(5);
    setCellValue(x, tracker, at, 0, "last");
    expect(sheetGrid(x, tracker).rows[4]).toEqual(["last"]);
  });

  it("reorders data rows and re-letters them", async () => {
    const { x, tracker } = await load();
    // Data rows: sheet rows 2,3(empty),4 -> order [2,0,1] puts old row 4 first.
    reorderRows(x, tracker, [2, 0, 1]);
    const { rows } = sheetGrid(x, tracker);
    expect(rows[1]).toEqual([9]);
    expect(rows[2]).toEqual([42, 5, true, "kept <me>"]);
    expect(rows[3]).toEqual([]); // the empty old row 3 lands last
    expect(
      must(cellEl(x, tracker, 2, 0)).attrs.some(
        (a) => a.name === "r" && a.value === "A2",
      ),
    ).toBe(true);
  });

  it("keeps rows below the data region untouched", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 6, 0, "below");
    reorderRows(x, tracker, [2, 0, 1]);
    expect(sheetGrid(x, tracker).rows[5]).toEqual(["below"]);
    expect(rowEl(x, tracker, 6)).not.toBeNull();
  });

  it("refuses an order that is not a permutation", async () => {
    const { x, tracker } = await load();
    expect(() => reorderRows(x, tracker, [0, 0, 1])).toThrow();
    expect(() => reorderRows(x, tracker, [0, 3])).toThrow();
  });
});

describe("writeXlsx", () => {
  it("round-trips through a second read with every value intact", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 2, 0, "changed");
    const bytes = await writeXlsx(x);
    const again = await readXlsx(bytes);
    expect(again.sheets.map((s) => s.title)).toEqual(["Tracker", "Notes & Co"]);
    expect(sheetGrid(again, must(again.sheets[0])).rows[1]?.[0]).toBe(
      "changed",
    );
    expect(sheetGrid(again, must(again.sheets[1])).rows[0]).toEqual([1]);
  });

  it("copies untouched parts byte for byte", async () => {
    const { x, tracker } = await load();
    setCellValue(x, tracker, 2, 0, "changed");
    const bytes = await writeXlsx(x);
    const again = await readXlsx(bytes);
    const media = again.parts.get("xl/media/image1.png");
    expect(media).toEqual(MEDIA);
  });

  it("drops the calc chain and asks for a full recalculation", async () => {
    const { x } = await load();
    const bytes = await writeXlsx(x);
    const again = await readXlsx(bytes);
    expect([...again.parts.keys()].some((p) => /calcChain/i.test(p))).toBe(
      false,
    );
    const wb = must(again.parts.get("xl/workbook.xml"));
    expect(new TextDecoder().decode(wb)).toContain('fullCalcOnLoad="1"');
    const types = new TextDecoder().decode(
      must(again.parts.get("[Content_Types].xml")),
    );
    expect(types).not.toContain("calcChain");
    // The relationship to the chain goes too: a dangling rel makes Excel complain.
    const rels = new TextDecoder().decode(
      must(again.parts.get("xl/_rels/workbook.xml.rels")),
    );
    expect(rels).not.toContain("calcChain");
  });

  it("adds a sheet that reads back with its rows", async () => {
    const { x } = await load();
    const added = addSheet(x, "Settings");
    setCellValue(x, added, 1, 0, "Key");
    setCellValue(x, added, 2, 0, "Status mode");
    const bytes = await writeXlsx(x);
    const again = await readXlsx(bytes);
    expect(again.sheets.map((s) => s.title)).toContain("Settings");
    const settings = must(again.sheets.find((s) => s.title === "Settings"));
    expect(sheetGrid(again, settings).rows).toEqual([["Key"], ["Status mode"]]);
    const types = new TextDecoder().decode(
      must(again.parts.get("[Content_Types].xml")),
    );
    expect(types).toContain(`/${added.path}`);
  });
});
