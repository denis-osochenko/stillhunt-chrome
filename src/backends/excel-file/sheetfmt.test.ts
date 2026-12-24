import { describe, expect, it } from "vitest";
import { MARKER } from "@/tracker/formulas";
import { must } from "@@/test/helpers/must";
import { writeZip } from "./zip";
import {
  readXlsx,
  writeXlsx,
  parsePart,
  cellEl,
  type XlSheet,
  type Xlsx,
} from "./xlsx";
import {
  attr,
  childrenNamed,
  find,
  rootOf,
  textOf,
  type XmlElement,
} from "./xml";
import {
  LAST_ROW,
  freezeTopRow,
  isRowFrozen,
  quoteTitle,
  rewriteColorRules,
  setAutoFilter,
  setListDropdown,
  styleHeaderRow,
} from "./sheetfmt";

const enc = new TextEncoder();

const MAIN_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c><c r="B1" t="inlineStr"><is><t>Title</t></is></c><c r="C1" t="inlineStr"><is><t>Status</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Acme</t></is></c></row></sheetData></worksheet>`;

const STATUS_SHEET_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Label</t></is></c></row></sheetData></worksheet>`;

async function load(
  main = MAIN_XML,
): Promise<{ x: Xlsx; main: XlSheet; statuses: XlSheet }> {
  const bytes = await writeZip([
    {
      name: "[Content_Types].xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    },
    {
      name: "xl/workbook.xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/><sheet name="Statuses" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`),
    },
    { name: "xl/worksheets/sheet1.xml", bytes: enc.encode(main) },
    { name: "xl/worksheets/sheet2.xml", bytes: enc.encode(STATUS_SHEET_XML) },
  ]);
  const x = await readXlsx(bytes);
  return { x, main: must(x.sheets[0]), statuses: must(x.sheets[1]) };
}

const rootOfSheet = (x: Xlsx, sheet: XlSheet): XmlElement =>
  must(rootOf(parsePart(x, sheet.path) ?? []));

describe("freezeTopRow", () => {
  it("freezes the header row and survives a round trip", async () => {
    const { x, main } = await load();
    expect(isRowFrozen(x, main)).toBe(false);
    freezeTopRow(x, main);
    expect(isRowFrozen(x, main)).toBe(true);
    const again = await readXlsx(await writeXlsx(x));
    expect(isRowFrozen(again, must(again.sheets[0]))).toBe(true);
    const pane = must(find(rootOfSheet(again, must(again.sheets[0])), "pane"));
    expect(attr(pane, "ySplit")).toBe("1");
    expect(attr(pane, "topLeftCell")).toBe("A2");
  });

  it("replaces an existing pane and keeps the view's other children", async () => {
    const withPane = MAIN_XML.replace(
      "</worksheet>",
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="5" state="frozen"/><selection pane="topLeft"/></sheetView></sheetViews></worksheet>',
    );
    const { x, main } = await load(withPane);
    freezeTopRow(x, main);
    const views = must(find(rootOfSheet(x, main), "sheetViews"));
    const view = must(childrenNamed(views, "sheetView")[0]);
    const panes = childrenNamed(view, "pane");
    expect(panes).toHaveLength(1);
    expect(attr(must(panes[0]), "ySplit")).toBe("1");
    expect(find(views, "selection")).not.toBeNull();
  });
});

describe("setAutoFilter", () => {
  it("adds the filter over the header row, after the sheet data", async () => {
    const { x, main } = await load();
    setAutoFilter(x, main, 3);
    const names = rootOfSheet(x, main)
      .children.filter((c) => c.kind === "element")
      .map((c) => c.name);
    expect(names.indexOf("autoFilter")).toBeGreaterThan(
      names.indexOf("sheetData"),
    );
    expect(attr(must(find(rootOfSheet(x, main), "autoFilter")), "ref")).toBe(
      "A1:C1",
    );
  });

  it("moves an existing filter and survives a round trip", async () => {
    const { x, main } = await load(
      MAIN_XML.replace("</worksheet>", '<autoFilter ref="A1:A1"/></worksheet>'),
    );
    setAutoFilter(x, main, 8);
    expect(attr(must(find(rootOfSheet(x, main), "autoFilter")), "ref")).toBe(
      "A1:H1",
    );
    const again = await readXlsx(await writeXlsx(x));
    expect(
      attr(
        must(find(rootOfSheet(again, must(again.sheets[0])), "autoFilter")),
        "ref",
      ),
    ).toBe("A1:H1");
  });
});

describe("setListDropdown", () => {
  const ourDv = (source: string, row = 2): string =>
    `<dataValidation type="list" allowBlank="1" sqref="C2:C${LAST_ROW}"><formula1>${source}!$A$${row}:$A$${LAST_ROW}</formula1></dataValidation>`;
  const withDvs = (inner: string) =>
    MAIN_XML.replace(
      "</worksheet>",
      `<dataValidations count="1">${inner}</dataValidations></worksheet>`,
    );

  it("adds the dropdown with its source range", async () => {
    const { x, main } = await load();
    setListDropdown(x, main, 2, true, "Statuses");
    const list = must(find(rootOfSheet(x, main), "dataValidations"));
    expect(attr(list, "count")).toBe("1");
    const dv = must(childrenNamed(list, "dataValidation")[0]);
    expect(attr(dv, "type")).toBe("list");
    expect(attr(dv, "sqref")).toBe(`C2:C${LAST_ROW}`);
    expect(textOf(must(childrenNamed(dv, "formula1")[0]))).toBe(
      `'Statuses'!$A$2:$A$${LAST_ROW}`,
    );
  });

  it("replaces our own dropdown instead of adding a second one", async () => {
    const { x, main } = await load(withDvs(ourDv("'Statuses'")));
    setListDropdown(x, main, 2, true, "Statuses");
    const list = must(find(rootOfSheet(x, main), "dataValidations"));
    expect(childrenNamed(list, "dataValidation")).toHaveLength(1);
    expect(attr(list, "count")).toBe("1");
  });

  it("counts an unquoted title and a drifted start row as ours", async () => {
    const unquoted = await load(withDvs(ourDv("Statuses")));
    setListDropdown(unquoted.x, unquoted.main, 2, true, "Statuses");
    expect(
      childrenNamed(
        must(find(rootOfSheet(unquoted.x, unquoted.main), "dataValidations")),
        "dataValidation",
      ),
    ).toHaveLength(1);
    const drifted = await load(withDvs(ourDv("'Statuses'", 5)));
    setListDropdown(drifted.x, drifted.main, 2, true, "Statuses");
    expect(
      childrenNamed(
        must(find(rootOfSheet(drifted.x, drifted.main), "dataValidations")),
        "dataValidation",
      ),
    ).toHaveLength(1);
  });

  it("removes only our dropdowns when off", async () => {
    const userDv = `<dataValidation type="custom" sqref="A2:A10"><formula1>LEN(A2)&gt;0</formula1></dataValidation>`;
    const { x, main } = await load(
      MAIN_XML.replace(
        "</worksheet>",
        `<dataValidations count="2">${ourDv("'Statuses'")}${userDv}</dataValidations></worksheet>`,
      ),
    );
    setListDropdown(x, main, 2, false, "Statuses");
    const list = must(find(rootOfSheet(x, main), "dataValidations"));
    expect(attr(list, "count")).toBe("1");
    expect(attr(must(childrenNamed(list, "dataValidation")[0]), "type")).toBe(
      "custom",
    );
  });

  it("leaves a sheet without our dropdown alone when off", async () => {
    const { x, main } = await load();
    setListDropdown(x, main, 2, false, "Statuses");
    expect(x.dirty.has(main.path)).toBe(false);
    expect(find(rootOfSheet(x, main), "dataValidation")).toBeNull();
  });

  it("is a no-op for a dropdown from another source", async () => {
    const { x, main } = await load(withDvs(ourDv("'Categories'")));
    setListDropdown(x, main, 2, true, "Statuses");
    expect(
      childrenNamed(
        must(find(rootOfSheet(x, main), "dataValidations")),
        "dataValidation",
      ),
    ).toHaveLength(2); // the Categories one stays
  });
});

describe("rewriteColorRules", () => {
  const spec = {
    kind: "category" as const,
    category: "Offer",
    labels: ["Got an offer"],
    color: "#B6D7A8",
  };
  const userRule = `<conditionalFormatting sqref="E1:E10"><cfRule type="cellIs" operator="equal" priority="1"><formula>1</formula></cfRule></conditionalFormatting>`;
  const ourRule = `<conditionalFormatting sqref="A1:C1048576"><cfRule type="expression" dxfId="0" priority="2"><formula>AND(${MARKER},ROW()&gt;1)</formula></cfRule></conditionalFormatting>`;

  it("replaces our rules and keeps the user's block", async () => {
    const { x, main } = await load(
      MAIN_XML.replace("</worksheet>", `${userRule}${ourRule}</worksheet>`),
    );
    rewriteColorRules(x, main, 2, 3, [spec]);
    const blocks = childrenNamed(rootOfSheet(x, main), "conditionalFormatting");
    expect(blocks).toHaveLength(2);
    expect(
      attr(must(childrenNamed(must(blocks[0]), "cfRule")[0]), "type"),
    ).toBe("cellIs");
    const ours = must(childrenNamed(must(blocks[1]), "cfRule")[0]);
    expect(attr(ours, "type")).toBe("expression");
    expect(attr(ours, "priority")).toBe("2"); // after the user's priority 1
    expect(textOf(must(childrenNamed(ours, "formula")[0]))).toContain(
      `AND(${MARKER}`,
    );
    expect(textOf(must(childrenNamed(ours, "formula")[0]))).toContain("$C1"); // the status column
    expect(attr(must(blocks[1]), "sqref")).toBe(`A1:C${LAST_ROW}`);
    expect(Number(attr(ours, "dxfId"))).toBeGreaterThanOrEqual(0);
  });

  it("keeps priorities unique when a user rule has none", async () => {
    const { x, main } = await load(
      MAIN_XML.replace(
        "</worksheet>",
        `<conditionalFormatting sqref="E1:E10"><cfRule type="cellIs" operator="equal"><formula>1</formula></cfRule></conditionalFormatting></worksheet>`,
      ),
    );
    rewriteColorRules(x, main, 2, 3, [
      spec,
      { ...spec, category: "Saved", color: "#FFF2CC" },
    ]);
    const blocks = childrenNamed(rootOfSheet(x, main), "conditionalFormatting");
    const priorities = blocks.flatMap((b) =>
      childrenNamed(b, "cfRule").map((r) => attr(r, "priority")),
    );
    expect(priorities).toEqual([undefined, "1", "2"]); // the user's rule keeps its place
  });

  it("drops an empty block and survives a round trip", async () => {
    const { x, main } = await load(
      MAIN_XML.replace("</worksheet>", `${ourRule}${ourRule}</worksheet>`),
    );
    rewriteColorRules(x, main, 2, 3, [spec]);
    expect(
      childrenNamed(rootOfSheet(x, main), "conditionalFormatting"),
    ).toHaveLength(1);
    const again = await readXlsx(await writeXlsx(x));
    const after = childrenNamed(
      rootOfSheet(again, must(again.sheets[0])),
      "conditionalFormatting",
    );
    expect(after).toHaveLength(1);
    expect(
      textOf(
        must(
          childrenNamed(
            must(childrenNamed(must(after[0]), "cfRule")[0]),
            "formula",
          )[0],
        ),
      ),
    ).toContain(`AND(${MARKER}`);
  });
});

describe("styleHeaderRow", () => {
  it("styles every header cell and freezes the row", async () => {
    const { x, main } = await load();
    styleHeaderRow(x, main, 3);
    expect(isRowFrozen(x, main)).toBe(true);
    const s1 = attr(must(cellEl(x, main, 1, 0)), "s");
    expect(s1).toBeDefined();
    expect(attr(must(cellEl(x, main, 1, 2)), "s")).toBe(s1);
    const again = await readXlsx(await writeXlsx(x));
    expect(attr(must(cellEl(again, must(again.sheets[0]), 1, 0)), "s")).toBe(
      s1,
    );
  });

  it("only freezes a sheet without data", async () => {
    const { x, main } = await load(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>`,
    );
    styleHeaderRow(x, main, 3);
    expect(isRowFrozen(x, main)).toBe(true);
  });
});

describe("quoteTitle", () => {
  it("always quotes and doubles single quotes", () => {
    expect(quoteTitle("Statuses")).toBe("'Statuses'");
    expect(quoteTitle("O'Brien")).toBe("'O''Brien'");
  });
});
