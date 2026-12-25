import { describe, expect, it } from "vitest";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { parseXml, type XmlElement } from "../container/xml";
import { TrackerError } from "@/errors";
import { Workbook } from "./workbook";

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const utf16 = (name: string): number[] =>
  [...name].flatMap((ch) => [ch.charCodeAt(0), 0]);

async function bytesOf(parts: Record<string, string>): Promise<Uint8Array> {
  return zipOf(parts);
}

/** Expects a rejected promise with a file error of this code. */
async function expectFileError(
  p: Promise<unknown>,
  code: string,
): Promise<void> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(TrackerError);
  expect((error as TrackerError).code).toBe(code);
}

function trackerParts(): Record<string, string> {
  return workbookParts({
    sheets: [
      {
        title: "Tracker",
        rows: [
          ["Name", "Qty"],
          ["Ann", 2],
        ],
      },
      { title: "Settings", rows: [["Key", "Value"]] },
    ],
  });
}

describe("Workbook.open", () => {
  it("opens a plain workbook and lists its worksheets and tabs", async () => {
    const wb = await Workbook.open(await bytesOf(trackerParts()));
    expect(wb.sheets().map((s) => s.title)).toEqual(["Tracker", "Settings"]);
    expect(wb.tabTitles()).toEqual(["Tracker", "Settings"]);
    expect(wb.main().title).toBe("Tracker");
    expect(wb.main().table()).toEqual([
      ["Name", "Qty"],
      ["Ann", 2],
    ]);
    expect(wb.date1904).toBe(false);
    expect(wb.changed).toBe(false);
  });

  it("reads the date system from the workbook properties", async () => {
    const parts = trackerParts();
    parts["xl/workbook.xml"] =
      parts["xl/workbook.xml"]?.replace(
        "<sheets>",
        '<workbookPr date1904="1"/><sheets>',
      ) ?? "";
    expect((await Workbook.open(await bytesOf(parts))).date1904).toBe(true);
  });

  it("reads the strict types of a strict file by their last path segment", async () => {
    const parts = trackerParts();
    for (const name of ["_rels/.rels", "xl/_rels/workbook.xml.rels"]) {
      parts[name] =
        parts[name]?.replace(
          /http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\//g,
          "http://purl.oclc.org/ooxml/officeDocument/relationships/",
        ) ?? "";
    }
    const wb = await Workbook.open(await bytesOf(parts));
    expect(wb.main().table()[1]).toEqual(["Ann", 2]);
  });

  it("maps an encrypted zip to FileProtected", async () => {
    const bytes = await bytesOf(trackerParts());
    // Set the encryption flag on every central directory entry.
    for (let i = 0; i + 10 < bytes.length; i++) {
      if (
        bytes[i] === 0x50 &&
        bytes[i + 1] === 0x4b &&
        bytes[i + 2] === 0x01 &&
        bytes[i + 3] === 0x02
      )
        bytes[i + 8] = 1;
    }
    await expectFileError(Workbook.open(bytes), "FileProtected");
  });

  it("maps a file that is not a zip, or a damaged one, to FileUnreadable", async () => {
    await expectFileError(
      Workbook.open(new TextEncoder().encode("hello")),
      "FileUnreadable",
    );
    const parts = trackerParts();
    parts["xl/workbook.xml"] = "<workbook><sheets>";
    await expectFileError(
      Workbook.open(await bytesOf(parts)),
      "FileUnreadable",
    );
  });

  it("maps a workbook without a main part, a sheet or a worksheet to FileUnreadable", async () => {
    const noMain = trackerParts();
    noMain["_rels/.rels"] =
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';
    await expectFileError(
      Workbook.open(await bytesOf(noMain)),
      "FileUnreadable",
    );

    const chartOnly = trackerParts();
    chartOnly["xl/workbook.xml"] =
      chartOnly["xl/workbook.xml"]?.replace(
        /<sheets>.*<\/sheets>/,
        '<sheets><sheet name="Chart" sheetId="1" r:id="rId1"/></sheets>',
      ) ?? "";
    chartOnly["xl/_rels/workbook.xml.rels"] =
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>';
    chartOnly["xl/chartsheets/sheet1.xml"] =
      '<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>';
    await expectFileError(
      Workbook.open(await bytesOf(chartOnly)),
      "FileUnreadable",
    );
  });

  it("maps a macro-enabled or template main part to FileUnreadable", async () => {
    const parts = trackerParts();
    parts["[Content_Types].xml"] =
      parts["[Content_Types].xml"]?.replace(
        "spreadsheetml.sheet.main+xml",
        "ms-excel.sheet.macroEnabled.main+xml",
      ) ?? "";
    await expectFileError(
      Workbook.open(await bytesOf(parts)),
      "FileUnreadable",
    );
  });

  it("refuses a digital signature as FileUnsupported", async () => {
    const parts = trackerParts();
    parts["_xmlsignatures/sig1.xml"] = "<Signature/>";
    await expectFileError(
      Workbook.open(await bytesOf(parts)),
      "FileUnsupported",
    );
  });

  it("classifies a compound file: encrypted is protected, an old .xls is unreadable, other is protected", async () => {
    const encrypted = new Uint8Array([
      ...OLE,
      ...utf16("EncryptedPackage"),
      0,
      0,
    ]);
    await expectFileError(Workbook.open(encrypted), "FileProtected");
    const old = new Uint8Array([...OLE, ...utf16("Workbook"), 0, 0]);
    await expectFileError(Workbook.open(old), "FileUnreadable");
    const book = new Uint8Array([...OLE, ...utf16("Book"), 0, 0]);
    await expectFileError(Workbook.open(book), "FileUnreadable");
    const unknown = new Uint8Array([...OLE, 0, 0, 0, 0]);
    await expectFileError(Workbook.open(unknown), "FileProtected");
    const both = new Uint8Array([
      ...OLE,
      ...utf16("Workbook"),
      ...utf16("EncryptedPackage"),
    ]);
    await expectFileError(Workbook.open(both), "FileProtected");
  });
});

describe("Workbook tabs", () => {
  it("finds the tracker tab in any case, else the first worksheet", async () => {
    const parts = trackerParts();
    parts["xl/workbook.xml"] =
      parts["xl/workbook.xml"]?.replace('name="Tracker"', 'name="TRACKER"') ??
      "";
    expect((await Workbook.open(await bytesOf(parts))).main().title).toBe(
      "TRACKER",
    );
    const none = workbookParts({
      sheets: [{ title: "First" }, { title: "Second" }],
    });
    expect((await Workbook.open(await bytesOf(none))).main().title).toBe(
      "First",
    );
  });

  it("finds another tab in any case, but never the main one, and never a chart tab", async () => {
    const parts = trackerParts();
    parts["xl/workbook.xml"] =
      parts["xl/workbook.xml"]?.replace(
        "</sheets>",
        '<sheet name="Chart" sheetId="9" r:id="rId9"/></sheets>',
      ) ?? "";
    parts["xl/_rels/workbook.xml.rels"] =
      parts["xl/_rels/workbook.xml.rels"]?.replace(
        "</Relationships>",
        '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>',
      ) ?? "";
    parts["xl/chartsheets/sheet1.xml"] =
      '<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>';
    const wb = await Workbook.open(await bytesOf(parts));
    expect(wb.tab("settings")?.title).toBe("Settings");
    expect(wb.tab("SETTINGS")?.title).toBe("Settings");
    expect(wb.tab("tracker")).toBeUndefined();
    expect(wb.tab("Chart")).toBeUndefined();
    expect(wb.tabTitles()).toEqual(["Tracker", "Settings", "Chart"]);
    expect(wb.sheets().map((s) => s.title)).toEqual(["Tracker", "Settings"]);
  });
});

describe("Workbook.addSheet", () => {
  it("adds a worksheet at the end, with its part, content type, relationship and sheet id", async () => {
    const wb = await Workbook.open(await bytesOf(trackerParts()));
    const added = wb.addSheet("Log");
    expect(added.part).toBe("xl/worksheets/sheet3.xml");
    expect(added.title).toBe("Log");
    expect(wb.tabTitles()).toEqual(["Tracker", "Settings", "Log"]);
    expect(wb.pkg.contentType("xl/worksheets/sheet3.xml")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
    );
    expect(
      wb.pkg
        .rels("xl/workbook.xml")
        .find((r) => r.target === "xl/worksheets/sheet3.xml")?.type,
    ).toBe(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
    );
    expect(wb.changed).toBe(true);
    const saved = await partsOf(await wb.pkg.save());
    expect(saved["xl/workbook.xml"]).toContain(
      '<sheet name="Log" sheetId="3" r:id="rId6"/>',
    );
    expect(saved["xl/worksheets/sheet3.xml"]).toContain("<sheetData/>");
  });

  it("uses the namespace and prefix of the main sheet and reads back after a save", async () => {
    const parts = trackerParts();
    parts["xl/worksheets/sheet1.xml"] =
      '<?xml version="1.0"?><x:worksheet xmlns:x="urn:main"><x:sheetData/></x:worksheet>';
    const wb = await Workbook.open(await bytesOf(parts));
    const log = wb.addSheet("Log");
    log.set(0, 0, "first");
    const reopened = await Workbook.open(await wb.save());
    const back = reopened.tab("Log");
    expect(back?.table()).toEqual([["first"]]);
    const text = reopened.pkg.text("xl/worksheets/sheet3.xml");
    expect(text).toContain('<x:worksheet xmlns:x="urn:main">');
  });

  it("gives the new sheet a free sheet id after the largest", async () => {
    const parts = trackerParts();
    parts["xl/workbook.xml"] =
      parts["xl/workbook.xml"]?.replace('sheetId="2"', 'sheetId="7"') ?? "";
    const wb = await Workbook.open(await bytesOf(parts));
    wb.addSheet("A");
    const saved = await partsOf(await wb.pkg.save());
    expect(saved["xl/workbook.xml"]).toContain('sheetId="8"');
  });
});

describe("Workbook.save", () => {
  it("returns the same bytes for every part of an unchanged workbook", async () => {
    const parts = trackerParts();
    const wb = await Workbook.open(await bytesOf(parts));
    wb.main().table();
    wb.main().formulas();
    wb.main().styleAt(0, 0);
    expect(wb.changed).toBe(false);
    const saved = await partsOf(await wb.save());
    for (const [name, text] of Object.entries(parts))
      expect(saved[name]).toBe(text);
  });

  it("leaves every part but the written sheet byte-identical after a cell write", async () => {
    const parts = trackerParts();
    const wb = await Workbook.open(await bytesOf(parts));
    wb.main().set(1, 1, 5);
    expect(wb.changed).toBe(true);
    const saved = await partsOf(await wb.save());
    expect(Object.keys(saved).sort()).toEqual(Object.keys(parts).sort());
    for (const [name, text] of Object.entries(parts)) {
      if (name === "xl/worksheets/sheet1.xml") continue;
      expect(saved[name], name).toBe(text);
    }
    expect(saved["xl/worksheets/sheet1.xml"]).toContain(
      '<c r="B2"><v>5</v></c>',
    );
    const again = await Workbook.open(await wb.save());
    expect(again.main().table()).toEqual([
      ["Name", "Qty"],
      ["Ann", 5],
    ]);
  });

  it("marks a workbook with formulas to recalculate, creating calcPr at its place", async () => {
    const parts = trackerParts();
    parts["xl/worksheets/sheet1.xml"] =
      parts["xl/worksheets/sheet1.xml"]?.replace(
        "<v>2</v></c>",
        '<v>2</v></c><c r="C2"><f>B2*2</f><v>4</v></c>',
      ) ?? "";
    parts["xl/workbook.xml"] =
      parts["xl/workbook.xml"]?.replace(
        "</workbook>",
        "<extLst/></workbook>",
      ) ?? "";
    const wb = await Workbook.open(await bytesOf(parts));
    const saved = await partsOf(await wb.save());
    expect(saved["xl/workbook.xml"]).toContain(
      '<calcPr fullCalcOnLoad="1"/><extLst/></workbook>',
    );
  });

  it("sets fullCalcOnLoad on an existing calcPr and leaves a workbook without formulas alone", async () => {
    const parts = trackerParts();
    parts["xl/workbook.xml"] =
      parts["xl/workbook.xml"]?.replace(
        "</workbook>",
        '<calcPr calcId="191029"/></workbook>',
      ) ?? "";
    const plain = await Workbook.open(await bytesOf(parts));
    expect(plain.changed).toBe(false);
    expect((await partsOf(await plain.save()))["xl/workbook.xml"]).toBe(
      parts["xl/workbook.xml"],
    );

    parts["xl/worksheets/sheet1.xml"] =
      parts["xl/worksheets/sheet1.xml"]?.replace(
        "<v>2</v></c>",
        '<v>2</v></c><c r="C2"><f>1</f></c>',
      ) ?? "";
    const withFormula = await Workbook.open(await bytesOf(parts));
    const saved = await partsOf(await withFormula.save());
    expect(saved["xl/workbook.xml"]).toContain(
      '<calcPr calcId="191029" fullCalcOnLoad="1"/>',
    );
  });
});

describe("Workbook values", () => {
  const SAMPLES = ["_x0041_ & <Co>", "a\nb", "\u0001", "ünï", "  spaced "];

  it.each(SAMPLES)("round trips %j through save and open", async (value) => {
    const wb = await Workbook.open(await bytesOf(trackerParts()));
    wb.main().set(2, 0, value);
    const back = await Workbook.open(await wb.save());
    expect(back.main().table()[2]?.[0]).toBe(value);
  });

  it("keeps the rich text of a shared string and reads its file text", async () => {
    const parts = trackerParts();
    parts["xl/sharedStrings.xml"] =
      parts["xl/sharedStrings.xml"]?.replace(
        '<si><t xml:space="preserve">Ann</t></si>',
        "<si><r><t>A</t></r><r><t>nn_x0021_</t></r></si>",
      ) ?? "";
    const wb = await Workbook.open(await bytesOf(parts));
    expect(wb.main().table()[1]?.[0]).toBe("Ann!");
    expect(parseXml(wb.pkg.text("xl/workbook.xml")).root.name).toBe("workbook");
    expect((wb.main().root as XmlElement).name).toBe("worksheet");
  });
});

describe("Workbook: the calculation chain", () => {
  /** A Tracker tab with a formula in B1 and a value in A1, and a calculation chain that names B1. */
  function withChain(): Record<string, string> {
    const parts = workbookParts({
      sheets: [{ title: "Tracker", rows: [[1, null]] }],
    });
    const sheetXml = (parts["xl/worksheets/sheet1.xml"] ?? "").replace(
      '<c r="A1"><v>1</v></c>',
      '<c r="A1"><v>1</v></c><c r="B1"><f>A1*2</f><v>2</v></c>',
    );
    const rels = (parts["xl/_rels/workbook.xml.rels"] ?? "").replace(
      "</Relationships>",
      '<Relationship Id="rIdChain" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>',
    );
    return {
      ...parts,
      "xl/worksheets/sheet1.xml": sheetXml,
      "xl/_rels/workbook.xml.rels": rels,
      "xl/calcChain.xml":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B1" i="1"/></calcChain>',
    };
  }

  it("drops the chain when a cell that held a formula is written over", async () => {
    const book = await Workbook.open(await zipOf(withChain()));
    book.main().set(0, 1, "replaced");
    const out = await partsOf(await book.save());
    expect(out["xl/calcChain.xml"]).toBeUndefined();
    expect(out["xl/_rels/workbook.xml.rels"]).not.toContain("calcChain");
  });

  it("keeps the chain when a cell without a formula is written", async () => {
    const book = await Workbook.open(await zipOf(withChain()));
    book.main().set(0, 0, 5);
    const out = await partsOf(await book.save());
    expect(out["xl/calcChain.xml"]).toBeDefined();
  });
});
