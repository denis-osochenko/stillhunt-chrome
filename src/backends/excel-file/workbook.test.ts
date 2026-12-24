import { describe, expect, it } from "vitest";
import { SchemaError } from "@/tracker/parse";
import { must } from "@@/test/helpers/must";
import { writeZip } from "./zip";
import { readXlsx, writeXlsx, type Xlsx } from "./xlsx";
import {
  findTabs,
  formulaSideTabs,
  hasAnyFormulas,
  hasPositionRefs,
  positionRefKinds,
  readWorkbook,
  writeTableDiff,
} from "./workbook";

const enc = new TextEncoder();

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB6D7A8"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`;

const TRACKER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c><c r="B1" t="inlineStr"><is><t>Title</t></is></c><c r="C1" t="inlineStr"><is><t>Status</t></is></c><c r="D1" t="inlineStr"><is><t>Extra</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Acme</t></is></c><c r="B2" t="inlineStr"><is><t>Engineer</t></is></c><c r="C2" t="s"><v>1</v></c><c r="D2"><v>42</v></c></row><row r="3"><c r="D3" s="1"><v>45000</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>Globex</t></is></c><c r="B4" t="inlineStr"><is><t>Designer</t></is></c><c r="C4" t="inlineStr"><is><t>Saved</t></is></c><c r="D4"><f>SUM(D2:D3)</f><v>45042</v></c></row></sheetData></worksheet>`;

const STATUSES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Label</t></is></c><c r="B1" t="inlineStr"><is><t>Category</t></is></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c></row></sheetData></worksheet>`;

const SETTINGS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Key</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Status mode</t></is></c><c r="B2" t="inlineStr"><is><t>Single</t></is></c></row></sheetData></worksheet>`;

const CATEGORIES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Category</t></is></c><c r="B1" t="inlineStr"><is><t>Color</t></is></c><c r="C1" t="inlineStr"><is><t>Meaning</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Offer</t></is></c><c r="B2" s="2" t="inlineStr"><is><t>junk text</t></is></c><c r="C2" t="inlineStr"><is><t>Got an offer</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Applied</t></is></c><c r="C3" t="inlineStr"><is><t>Applied, waiting</t></is></c></row></sheetData></worksheet>`;

interface Overrides {
  tracker?: string;
  statuses?: string;
  sheetsEl?: string;
  /** Adds a chart part to the package. */
  chart?: boolean;
  /** Adds a defined name to the workbook part. */
  definedNames?: boolean;
  /** Uses Excel's own `_xlnm.` name for the defined name instead of a user one. */
  builtinNames?: boolean;
}

async function loadBytes(over: Overrides = {}): Promise<Uint8Array> {
  const sheetsEl =
    over.sheetsEl ??
    `<sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/><sheet name="Statuses" sheetId="2" r:id="rId2"/><sheet name="Settings" sheetId="3" r:id="rId3"/><sheet name="Categories" sheetId="4" r:id="rId4"/></sheets>`;
  return writeZip([
    {
      name: "[Content_Types].xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    },
    {
      name: "xl/workbook.xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheetsEl}${
        over.definedNames === true
          ? `<definedNames><definedName name="${over.builtinNames === true ? "_xlnm._FilterDatabase" : "TrackerRows"}">Tracker!$A$1:$A$100</definedName></definedNames>`
          : ""
      }</workbook>`),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    },
    {
      name: "xl/sharedStrings.xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="2"><si><t>Got an offer</t></si><si><t>Offer</t></si></sst>`),
    },
    { name: "xl/styles.xml", bytes: enc.encode(STYLES_XML) },
    {
      name: "xl/worksheets/sheet1.xml",
      bytes: enc.encode(over.tracker ?? TRACKER_XML),
    },
    {
      name: "xl/worksheets/sheet2.xml",
      bytes: enc.encode(over.statuses ?? STATUSES_XML),
    },
    { name: "xl/worksheets/sheet3.xml", bytes: enc.encode(SETTINGS_XML) },
    { name: "xl/worksheets/sheet4.xml", bytes: enc.encode(CATEGORIES_XML) },
    ...(over.chart === true
      ? [
          {
            name: "xl/charts/chart1.xml",
            bytes: enc.encode(
              '<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"/>',
            ),
          },
        ]
      : []),
  ]);
}

async function load(over: Overrides = {}): Promise<Xlsx> {
  return readXlsx(await loadBytes(over));
}

describe("readWorkbook", () => {
  it("reads the four tabs into the document", async () => {
    const { doc, tabs } = await readWorkbook(await loadBytes());
    expect(tabs.main.title).toBe("Tracker");
    expect(doc.tables.main[0]).toEqual(["Company", "Title", "Status", "Extra"]);
    expect(doc.tables.main[1]).toEqual(["Acme", "Engineer", "Offer", 42]);
    // The row without a company stays in the raw table; parsing skips it.
    expect(doc.tables.main[2]).toEqual([null, null, null, 45000]);
    expect(doc.tables.statuses[1]).toEqual(["Got an offer", "Offer"]);
    expect(doc.tables.settings[1]).toEqual(["Status mode", "Single"]);
    expect(doc.tables.categories[0]).toEqual(["Category", "Color", "Meaning"]);
  });

  it("takes the Categories colours from the cell fills", async () => {
    const { doc } = await readWorkbook(await loadBytes());
    expect(must(doc.tables.categories[1])[1]).toBe("#B6D7A8"); // the fill, not the junk text
    expect(must(doc.tables.categories[2])[1]).toBe(""); // no fill counts as uncoloured
  });

  it("marks the formula cells and the typed cells", async () => {
    const { doc } = await readWorkbook(await loadBytes());
    expect(doc.formulas).toBeDefined();
    expect(must(doc.formulas).has("3:3")).toBe(true); // D4 holds the formula
    expect(must(doc.typed).get("1:3")).toBe("42");
    expect(must(doc.typed).get("2:3")).toBe("2023-03-15"); // the date style shows a date
    expect(must(doc.typed).get("3:3")).toBe("45042");
  });

  it("leaves formulas and typed out when the file has none", async () => {
    const plain = TRACKER_XML.replace(
      /<row r="2">.*<\/row>/,
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Acme</t></is></c></row>',
    )
      .replace(/<row r="3">.*<\/row>/, "")
      .replace(/<row r="4">.*<\/row>/, "");
    const { doc } = await readWorkbook(await loadBytes({ tracker: plain }));
    expect(doc.formulas).toBeUndefined();
    expect(doc.typed).toBeUndefined();
  });

  it("throws SchemaError for a workbook without sheets", async () => {
    await expect(
      readWorkbook(await loadBytes({ sheetsEl: "<sheets/>" })),
    ).rejects.toBeInstanceOf(SchemaError);
  });
});

describe("findTabs", () => {
  it("prefers the sheet named Tracker over the first one", async () => {
    const x = await load({
      sheetsEl: `<sheets><sheet name="Notes" sheetId="9" r:id="rId1"/><sheet name="tracker" sheetId="1" r:id="rId1"/><sheet name="Statuses" sheetId="2" r:id="rId2"/></sheets>`,
    });
    const tabs = findTabs(x);
    expect(tabs.main.title).toBe("tracker");
    expect(tabs.statuses?.title).toBe("Statuses");
    expect(tabs.settings).toBeUndefined();
    expect(tabs.categories).toBeUndefined();
  });

  it("never takes a side tab as the main sheet", async () => {
    const x = await load({
      sheetsEl: `<sheets><sheet name="Statuses" sheetId="2" r:id="rId2"/></sheets>`,
    });
    const tabs = findTabs(x);
    expect(tabs.main.title).toBe("Statuses");
    expect(tabs.statuses).toBeUndefined();
  });
});

describe("writeTableDiff", () => {
  it("writes only the cells that differ and survives a round trip", async () => {
    const state = await readWorkbook(await loadBytes());
    const after = [
      ["Label", "Category"],
      ["Got an offer", "Applied"],
    ];
    const written = writeTableDiff(
      state.book,
      must(state.tabs.statuses),
      state.doc.tables.statuses,
      after,
    );
    expect(written).toBe(1);
    const again = await readWorkbook(await writeXlsx(state.book));
    expect(again.doc.tables.statuses[1]).toEqual(["Got an offer", "Applied"]);
    // The untouched header keeps its text.
    expect(again.doc.tables.statuses[0]).toEqual(["Label", "Category"]);
  });

  it("writes nothing when the table already matches", async () => {
    const state = await readWorkbook(await loadBytes());
    const written = writeTableDiff(
      state.book,
      must(state.tabs.settings),
      state.doc.tables.settings,
      state.doc.tables.settings,
    );
    expect(written).toBe(0);
    expect(state.book.dirty.size).toBe(0);
  });
});

describe("hasPositionRefs", () => {
  it("counts formulas, chart parts and defined names", async () => {
    const plain = await load({
      tracker: TRACKER_XML.replace(/<f>SUM\(D2:D3\)<\/f>/, ""),
    });
    expect(hasPositionRefs(plain)).toBe(false);
    expect(hasPositionRefs(await load())).toBe(true); // the D4 formula
    expect(hasPositionRefs(await load({ chart: true }))).toBe(true);
    expect(hasPositionRefs(await load({ definedNames: true }))).toBe(true);
  });

  it("names the kinds of position-dependent content", async () => {
    const x = await load({ chart: true, definedNames: true });
    expect(positionRefKinds(x)).toEqual(["formulas", "charts", "named ranges"]);
  });

  it("ignores Excel's own _xlnm. names, like the autofilter range (PRD §5)", async () => {
    const x = await load({
      tracker: TRACKER_XML.replace(/<f>SUM\(D2:D3\)<\/f>/, ""),
      definedNames: true,
      builtinNames: true,
    });
    expect(hasPositionRefs(x)).toBe(false);
    expect(positionRefKinds(x)).toEqual([]);
  });
});

describe("formula detection", () => {
  it("names the side tabs holding a formula", async () => {
    const withFormula = STATUSES_XML.replace(
      '<c r="A2" t="s"><v>0</v></c>',
      '<c r="A2"><f>UPPER("x")</f><v>Got an offer</v></c>',
    );
    const x = await load({ statuses: withFormula });
    expect(formulaSideTabs(x, findTabs(x))).toEqual(["Statuses"]);
    expect(hasAnyFormulas(x)).toBe(true);
  });

  it("finds nothing in a clean workbook", async () => {
    const x = await load();
    // The main tab has a formula (D4), the side tabs are clean.
    expect(formulaSideTabs(x, findTabs(x))).toEqual([]);
    expect(hasAnyFormulas(x)).toBe(true);
    const noFormulas = await load({
      tracker: TRACKER_XML.replace(/<f>SUM\(D2:D3\)<\/f>/, ""),
    });
    expect(hasAnyFormulas(noFormulas)).toBe(false);
  });
});
