/**
 * The Excel-file preview (PRD §4.4): what opening a picked file would add,
 * and the refusals — unreadable bytes and a formula on a side tab.
 */
import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { must } from "@@/test/helpers/must";
import { inspectFile } from "./inspect";
import type { ExcelFile } from "./file";
import { createWorkbook } from "./create";
import { writeZip, type ZipEntry } from "./zip";
import { xmlDecl } from "./xlsx";

const enc = new TextEncoder();
const DECL = xmlDecl().raw;
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

const fileOf = (bytes: Uint8Array, name = "Job tracker.xlsx"): ExcelFile => ({
  name,
  read: () => Promise.resolve(bytes),
  write: () => Promise.reject(new Error("inspect never writes")),
});

const cell = (v: string): string =>
  `<c t="inlineStr"><is><t xml:space="preserve">${v}</t></is></c>`;

const sheetXml = (rows: string[][]): string =>
  `${DECL}<worksheet xmlns="${NS}"><sheetData>${rows
    .map((row, r) => `<row r="${r + 1}">${row.map(cell).join("")}</row>`)
    .join("")}</sheetData></worksheet>`;

const STYLES = `${DECL}<styleSheet xmlns="${NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`;

const part = (name: string, content: string): ZipEntry => ({
  name,
  bytes: enc.encode(content),
});

/** A workbook of the given sheets: each is its title plus its sheet XML. */
async function book(sheets: [string, string][]): Promise<Uint8Array> {
  const relType =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return writeZip([
    part(
      "[Content_Types].xml",
      `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join(
          "",
        )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ),
    part(
      "_rels/.rels",
      `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relType}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    part(
      "xl/workbook.xml",
      `${DECL}<workbook xmlns="${NS}"><sheets>${sheets
        .map(
          ([title], i) =>
            `<sheet name="${title}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
        )
        .join("")}</sheets></workbook>`,
    ),
    part(
      "xl/_rels/workbook.xml.rels",
      `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="${relType}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join(
          "",
        )}<Relationship Id="rId${sheets.length + 1}" Type="${relType}/styles" Target="styles.xml"/></Relationships>`,
    ),
    part("xl/styles.xml", STYLES),
    ...sheets.map(([, xml], i) => part(`xl/worksheets/sheet${i + 1}.xml`, xml)),
  ]);
}

const rows = (table: string[][]): string => sheetXml(table);

describe("inspectFile", () => {
  it("previews a created file as a ready tracker", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const preview = await inspectFile(fileOf(bytes));
    expect(preview).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: [],
      missingTabs: [],
      dataRows: 0,
      canEdit: true,
    });
  });

  it("describes what a plain sheet would be missing (PRD §4.4)", async () => {
    const bytes = await book([
      [
        "Sheet1",
        rows([
          ["Foo", "Bar"],
          ["Acme", "Engineer"],
          ["Globex", "Designer"],
          ["", ""],
        ]),
      ],
    ]);
    const preview = await inspectFile(fileOf(bytes));
    expect(preview.isTracker).toBe(false);
    expect(preview.tab).toBe("Sheet1");
    expect(preview.missingColumns).toEqual([...STANDARD_COLUMNS]);
    expect(preview.missingTabs).toEqual(["Statuses", "Categories", "Settings"]);
    expect(preview.dataRows).toBe(2);
    expect(preview.canEdit).toBe(true);
  });

  it("lists only the side tabs the file lacks", async () => {
    const bytes = await book([
      [
        "Tracker",
        rows([
          ["Company", "Title"],
          ["Acme", "Engineer"],
        ]),
      ],
      ["Settings", rows([["Key", "Value"]])],
    ]);
    const preview = await inspectFile(fileOf(bytes));
    expect(preview.isTracker).toBe(true);
    expect(preview.missingTabs).toEqual(["Statuses", "Categories"]);
  });

  it("refuses a file with a formula on a side tab (PRD §4.4)", async () => {
    const formulaCell = `<row r="2">${cell("Applied")}<c r="B2"><f>SUM(1,2)</f></c></row>`;
    const bytes = await book([
      [
        "Tracker",
        rows([
          ["Company", "Title"],
          ["Acme", "Engineer"],
        ]),
      ],
      [
        "Statuses",
        `${DECL}<worksheet xmlns="${NS}"><sheetData><row r="1">${cell("Label")}</row>${formulaCell}</sheetData></worksheet>`,
      ],
    ]);
    const err = await inspectFile(fileOf(bytes)).catch((e: unknown) => e);
    expect(must(err as Error).message).toBe(
      `"Job tracker.xlsx" contains Statuses, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
  });

  it("refuses bytes that are not a readable Excel file (PRD §4.4)", async () => {
    const err = await inspectFile(fileOf(enc.encode("not a zip"))).catch(
      (e: unknown) => e,
    );
    expect(must(err as Error).message).toBe(
      `"Job tracker.xlsx" isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    );
  });
});
